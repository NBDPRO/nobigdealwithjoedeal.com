/**
 * NBD Pro — Call Center ingest (Cube ACR → CRM)
 * ═══════════════════════════════════════════════════════════════
 *
 * Every 30 minutes: list the Drive folder Jo's call recorder (Cube ACR)
 * writes to, and file every new recording as a `phone_calls` doc on the
 * owner tenant — matched to the lead by phone number, sorted into a bucket
 * (customer / insurance / contact / unknown), the audio copied into private
 * Storage at calls/{owner}/cube-acr/… (owner-only read, server-only write —
 * the same lockdown as Thursday's recordings).
 *
 * Access: the functions' service account reads the folder Jo SHARED with it
 * (Viewer). No folder id lives in this public repo — the account finds the
 * one folder named "Cube ACR" it can see. integrations/callCenter.folderId
 * pins it once found.
 *
 * Ships DRY-RUN: unless CALL_CENTER_INGEST_ENABLED=true on this function's
 * revision it only lists and counts (counts land on integrations/callCenter,
 * no names, no audio, no call docs). Transcription + AI notes are the next
 * stage (call docs carry status 'stored', transcript null).
 *
 * All decisions live in call-center-logic.js (pure, unit-tested).
 */
'use strict';

const { onSchedule, softFail } = require('./integrations/heartbeat'); // heartbeat-wrapped drop-in for firebase-functions/v2/scheduler; softFail = a caught main failure still fails the run
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const MessagingControls = require('./messaging-controls');
const { getStorage } = require('firebase-admin/storage');
const L = require('./call-center-logic');
const MG = require('./call-merge-logic');
const TPL = require('./thursday-projection-logic'); // one call record (roadmap step 17C)
const PR = require('./promise-logic');
const CO = require('./call-outcome-logic'); // the one-tap outcome (2026-12-29)
const TCT = require('./task-call-text'); // a call task's call text, off the viewer-readable task (Q11)
const CL = require('./contact-labels');
const PV = require('./ping-volume-logic'); // digest dedupe + the repeat-number summary line (audit F6/F7)
const SystemMail = require('./system-mail'); // [NBD Pro System] subject + From label for Jo's own digests (2026-12-10)

const OWNER = process.env.NBD_OWNER_UID || '1phDvAVXHSg82wDLegAbQFq14Ci1';

// The missed-call auto-text's sender (missed-call-autotext.js; dark unless
// MISSED_CALL_AUTOTEXT_ENABLED === 'true'). Same Secret Manager names
// lead-alert.js uses; the Twilio SDK loads only on a real send.
const { defineSecret: _defineSecret } = require('firebase-functions/params');
const TWILIO_ACCOUNT_SID = _defineSecret('TWILIO_ACCOUNT_SID');
const TWILIO_AUTH_TOKEN = _defineSecret('TWILIO_AUTH_TOKEN');
const TWILIO_PHONE_NUMBER = _defineSecret('TWILIO_PHONE_NUMBER');
// recipient / companyProfile / nowMs: the missed-call plan's own window answer,
// handed to guardTwilio so the central check agrees with it (send-window.js).
async function sendAutoText({ to, body, recipient, companyProfile, nowMs }) {
  const { secretValue: sv } = require('./integrations/_shared');
  const sid = sv(TWILIO_ACCOUNT_SID), tok = sv(TWILIO_AUTH_TOKEN), from = sv(TWILIO_PHONE_NUMBER);
  if (!sid || !tok || !from) throw new Error('twilio-not-configured');
  return MessagingControls.guardTwilio(getFirestore(), require('twilio')(sid, tok)).messages.create({ to, from, body }, { recipient, companyProfile, nowMs });
}
// Another company's missed-call text (2026-12-15): from THAT company's own
// sender only (tenant-text-sender-logic.js), through the ISV parent account
// acting on the company's subaccount, never NBD's account or number. The
// parent's secrets are bound only when the platform flag is on at deploy
// time (the same rule as sendSMS), so a deploy before the parent account
// exists does not fail.
const TenantSender = require('./tenant-text-sender-logic');
const TWILIO_ISV_ACCOUNT_SID = _defineSecret('TWILIO_ISV_ACCOUNT_SID');
const TWILIO_ISV_AUTH_TOKEN = _defineSecret('TWILIO_ISV_AUTH_TOKEN');
const ISV_SECRETS = TenantSender.flagOn(process.env) ? [TWILIO_ISV_ACCOUNT_SID, TWILIO_ISV_AUTH_TOKEN] : [];
async function sendTenantAutoText({ to, body, recipient, companyProfile, nowMs, sender, companyId }) {
  if (!TenantSender.flagOn(process.env)) throw new Error('tenant-senders-off');
  if (!sender || !companyId || sender.companyId !== companyId) throw new Error('sender-tenant-mismatch');
  const { secretValue: sv } = require('./integrations/_shared');
  if (!TenantSender.senderShapeOk(sender, sv(TWILIO_PHONE_NUMBER))) throw new Error('sender-shape');
  const isvSid = sv(TWILIO_ISV_ACCOUNT_SID), isvTok = sv(TWILIO_ISV_AUTH_TOKEN);
  if (!isvSid || !isvTok) throw new Error('twilio-isv-not-configured');
  const client = require('twilio')(isvSid, isvTok, { accountSid: sender.subaccountSid });
  return MessagingControls.guardTwilio(getFirestore(), client).messages.create(
    { to, from: sender.fromE164, messagingServiceSid: sender.messagingServiceSid, body },
    { recipient, companyProfile, nowMs });
}
const CONFIG = 'integrations/callCenter';
const COLLECTION = 'phone_calls';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const FOLDER_NAME = 'Cube ACR';
const MAX_FILES_PER_RUN = 40;      // keeps one run well inside the timeout
const MAX_BYTES = 80 * 1024 * 1024;
// The newest day folders are read first on every run, ahead of any history
// backlog, so a slow or stuck backfill can never delay today's calls. On
// 2026-10-02 one 89 MB May recording failed every run, the scan stopped at
// its day, and every later day (Oct 2's calls included) went unread.
const RECENT_DAYS = 3;
function etYmd(ms) { return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); }
const enabled = () => process.env.CALL_CENTER_INGEST_ENABLED === 'true';

// The feed a run serves (Call to Close P2, multi-tenant call feed, design
// §3.3). NBD's own feed — OWNER, integrations/callCenter, the "Cube ACR"
// folder found by name, NBD's prompts — is the default and runs exactly as
// before (tests/call-to-close-tenantfeed-golden-2026-11-09.test.js pins it).
// A tenant feed comes only from loadTenantFeeds: its own owner uid, company,
// config doc, Drive folder id and prompt name / region.
const NBD_FEED = Object.freeze({ nbd: true, owner: OWNER, companyId: OWNER, configPath: CONFIG, folderId: null, tenant: null });
// A tenant feed's row: its owner's AND its company's (never a namesake uid in another company).
const inFeed = (f, row) => !!row && row.userId === f.owner && (f.nbd || row.companyId === f.companyId);

let _client = null;
let _testClient = null;
async function gclient() {
  if (_testClient) return _testClient;
  if (_client) return _client;
  const { GoogleAuth } = require('google-auth-library');
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
  const c = await auth.getClient();
  _client = { request: (o) => c.request(o) };
  return _client;
}

async function listAll(q, fields) {
  const c = await gclient();
  const out = [];
  let pageToken;
  do {
    const r = await c.request({
      url: DRIVE + '/files',
      params: { q, fields: 'nextPageToken, files(' + fields + ')', pageSize: 200, pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true },
    });
    out.push(...((r.data && r.data.files) || []));
    pageToken = r.data && r.data.nextPageToken;
  } while (pageToken);
  return out;
}

async function findRootFolder(cfg) {
  if (cfg && cfg.folderId) return cfg.folderId;
  const hits = await listAll("name = '" + FOLDER_NAME + "' and mimeType = '" + FOLDER_MIME + "' and trashed = false", 'id, name');
  return hits.length === 1 ? hits[0].id : (hits.length ? { ambiguous: hits.length } : null);
}

async function download(fileId) {
  const c = await gclient();
  const r = await c.request({ url: DRIVE + '/files/' + encodeURIComponent(fileId), params: { alt: 'media', supportsAllDrives: true }, responseType: 'arraybuffer' });
  return Buffer.from(r.data);
}

async function ownerLeads(db, feed) {
  const f = feed || NBD_FEED;
  const [a, b] = await Promise.all([
    db.collection('leads').where('companyId', '==', f.companyId).get(),
    db.collection('leads').where('userId', '==', f.owner).get(),
  ]);
  const byId = new Map();
  for (const s of [a, b]) s.forEach((d) => {
    if (byId.has(d.id)) return;
    const row = Object.assign({ id: d.id }, d.data());
    // A tenant feed: a lead its owner holds in ANOTHER company is not this tenant's.
    if (!f.nbd && row.companyId && row.companyId !== f.companyId) return;
    byId.set(d.id, row);
  });
  return [...byId.values()];
}

/** One ingest pass. Exported for the integration test (stubbed Drive). */
// `feed` (Call to Close P2): a tenant feed from loadTenantFeeds; NBD's when absent.
async function runIngest({ db, bucket, live, nowMs, feed }) {
  const fd = feed || NBD_FEED;
  const ref = db.doc(fd.configPath);
  const snap = await ref.get();
  const cfg = snap.exists ? snap.data() : {};
  if (cfg.paused === true) return { state: 'paused' };

  // A tenant reads only the folder id its config names: never a name search,
  // which could find NBD's (or another tenant's) "Cube ACR".
  const root = fd.nbd ? await findRootFolder(cfg) : fd.folderId;
  if (!root) return { state: 'not_shared' };
  if (typeof root === 'object') return { state: 'ambiguous_folder', count: root.ambiguous };

  // History starts 2026-01-01 and never earlier (L.HISTORY_FROM). If the floor
  // moved since the cursor was built, the scan restarts at it once.
  const floor = L.historyFloor(cfg.backfillFrom);
  const startCursor = L.scanCursor(cfg, floor);
  const days = await listAll("'" + root + "' in parents and mimeType = '" + FOLDER_MIME + "' and trashed = false", 'id, name, createdTime');
  const scan = L.foldersToScan(days, startCursor, floor);

  const index = L.buildPhoneIndex(await ownerLeads(db, fd));
  // Numbers Jo labeled personal AND confirmed "stop copying and transcribing"
  // (contact-labels.js captureOff): listed so the cursor advances, never copied.
  const labels = await CL.loadLabels(db, fd.companyId);
  const counts = { folders: scan.length, seen: 0, fresh: 0, stored: 0, skipped: 0, failed: 0, buckets: {} };
  let cursor = startCursor;
  let budget = MAX_FILES_PER_RUN;
  // A re-upload (Cube ACR "Force backup") is a new Drive id for a call already
  // filed: matched by file name for this owner and day. One read per day, only
  // when that day has a fresh file. A failed read files it (never lose a call).
  // The phone's own name for the same call (hand upload) differs, so a call is
  // also matched by start second + number (callKey).
  const callKey = (startedAtMs, digits) => 't:' + startedAtMs + '|' + (digits || '');
  const namesByDay = new Map();
  async function filedNames(ymd) {
    if (!namesByDay.has(ymd)) {
      const set = new Set();
      try {
        (await db.collection(COLLECTION).where('userId', '==', fd.owner).where('ymd', '==', ymd).get())
          .forEach((s) => {
            const d = s.data() || {};
            if (d.fileName) set.add(d.fileName);
            if (d.startedAtMs && d.phoneDigits) set.add(callKey(d.startedAtMs, d.phoneDigits));
          });
      } catch (_) { /* no guard this run */ }
      namesByDay.set(ymd, set);
    }
    return namesByDay.get(ymd);
  }

  // One day folder: file what's new; true when every recording in it is done.
  // loose = the top folder itself (2026-11-18: Cube ACR started uploading
  // there instead of into day folders): its subfolders are not files, and its
  // recordings are held to the history floor by the date in their name.
  async function fileDay(day, loose) {
    const files = await listAll("'" + day.id + "' in parents" + (loose ? " and mimeType != '" + FOLDER_MIME + "'" : '') + ' and trashed = false', 'id, name, size, mimeType, createdTime');
    files.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    let finishedDay = true;
    // Batched reads for "already filed?" (the top folder keeps growing, so in chunks).
    // Sidecars (.json, Cube ACR's per-call metadata) by name: duration only.
    const sidecars = new Map(files.filter((f) => /\.json$/i.test(f.name || '')).map((f) => [f.name, f]));
    const refs = files.map((f) => db.collection(COLLECTION).doc(L.callDocId(f.id)));
    const have = new Set();
    for (let i = 0; i < refs.length; i += 300) (await db.getAll(...refs.slice(i, i + 300))).forEach((s) => { if (s.exists) have.add(s.id); });
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (loose && f.mimeType === FOLDER_MIME) continue;
      if (sidecars.has(f.name)) continue; // read alongside its recording
      const parsed = L.parseCubeAcrName(f.name);
      if (!parsed) { counts.skipped++; continue; }
      if (loose && parsed.ymd < floor) continue;
      counts.seen++;
      const docRef = refs[i];
      if (have.has(docRef.id)) continue;
      const filed = await filedNames(parsed.ymd);
      const key = parsed.phoneDigits ? callKey(parsed.startedAtMs, parsed.phoneDigits) : null;
      if (filed.has(f.name) || (key && filed.has(key))) { counts.reuploaded = (counts.reuploaded || 0) + 1; continue; }
      // Too big to copy is permanent, not a retry: log it and move on, so it
      // never holds its day (and every day after it) open.
      if (Number(f.size) > MAX_BYTES) {
        counts.tooLarge = (counts.tooLarge || 0) + 1;
        logger.info('call_center_file_too_large', { fileId: f.id, mb: Math.round(Number(f.size) / 1048576) });
        continue;
      }
      counts.fresh++;
      const match = L.matchLead(parsed.phoneDigits, index);
      const bucketName = L.classifyCall(parsed, match);
      counts.buckets[bucketName] = (counts.buckets[bucketName] || 0) + 1;
      // (a number that became a customer after its label is captured: C-4)
      if (CL.captureOff(labels, parsed.phoneDigits, index.get(parsed.phoneDigits))) {
        // One metadata row (time, direction, number) so the Call Center still
        // shows that it rang; no audio copy, no Groq, no notes, no transcript.
        counts.labelSkipped = (counts.labelSkipped || 0) + 1;
        if (live) {
          await docRef.set(Object.assign(
            L.buildCallDoc({ ownerUid: fd.owner, companyId: fd.nbd ? undefined : fd.companyId, file: f, parsed, match, bucket: bucketName, storedPath: null, nowMs, durationSec: null }),
            { status: 'personal', audioRemoved: 'label', capturedByLabel: false, createdAt: FieldValue.serverTimestamp() }));
        }
        continue;
      }
      if (!live) continue;
      if (budget <= 0) { finishedDay = false; break; }
      budget--;
      try {
        const path = L.storagePath(fd.owner, parsed.ymd, f.id, parsed.ext);
        const bytes = await download(f.id);
        let durationSec = null;
        const side = sidecars.get(L.sidecarNameFor(f.name));
        if (side) {
          try { const meta = L.parseSidecar((await download(side.id)).toString('utf8')); if (meta) durationSec = meta.durationSec; } catch (_) { /* duration is optional */ }
        }
        if (durationSec != null && durationSec < L.SHORT_CALL_SEC) counts.short = (counts.short || 0) + 1;
        await bucket.file(path).save(bytes, { contentType: parsed.ext === 'm4a' ? 'audio/mp4' : (f.mimeType || 'application/octet-stream'), resumable: false, metadata: { cacheControl: 'private, max-age=0' } });
        const callDoc = L.buildCallDoc({ ownerUid: fd.owner, companyId: fd.nbd ? undefined : fd.companyId, file: f, parsed, match, bucket: bucketName, storedPath: path, nowMs, durationSec });
        await docRef.set(Object.assign({}, callDoc, { createdAt: FieldValue.serverTimestamp() }));
        counts.stored++;
        filed.add(f.name); if (key) filed.add(key); // its twin later in this run is a re-upload
        // One call record (roadmap step 17C): a call Thursday also took is
        // linked to its phone_calls/thursday_<id> projection, one card not two.
        let thuLink = null;
        if (callDoc.phoneDigits) {
          try { thuLink = await require('./thursday-projection').linkCubeRow({ db, cube: Object.assign({ id: docRef.id }, callDoc), log: logger }); }
          catch (e) { logger.warn('call_center_thursday_link_failed', { id: docRef.id, err: e && e.message }); }
        }
        // Speed-to-lead auto-text (2026-10-15): dark unless
        // MISSED_CALL_AUTOTEXT_ENABLED === 'true'; consented customers only.
        // 2026-10-19: ALSO needs messaging_controls/automations
        // missedCallAutotext === true and the global SMS switch (fail closed),
        // and at most maxPerRun per ingest run.
        // NBD's feed only: a tenant's call carries no replyDraft (NBD's
        // number and words; L.buildCallDoc), so it is never auto-texted.
        if (callDoc.replyDraft && process.env.MISSED_CALL_AUTOTEXT_ENABLED === 'true') {
          const auto = await MessagingControls.automationStatus(db, 'missedCallAutotext', 'sms', true);
          // One rule for both numbers (2026-12-29, dark): also needs the line to be reading replies.
          const OneRule = require('./missed-call-one-rule');
          if (auto.enabled && (counts.autoTexted || 0) < auto.maxPerRun && (!OneRule.enabled() || await OneRule.repliesRead(db))) {
            const r = await require('./missed-call-autotext').maybeAutoTextMissedCall({
              // Linked to Thursday's copy just above: she answered, so no auto-text.
              db, call: Object.assign({ id: docRef.id }, callDoc, thuLink ? { thursdayProjectionId: thuLink.projectionId } : {}), nowMs, tenantKey: OWNER, send: sendAutoText, logger,
            });
            if (r.sent) counts.autoTexted = (counts.autoTexted || 0) + 1;
          }
        }
        // Another company's missed call (2026-12-15): texted only from that
        // company's OWN number, in its own name, with its own consent
        // (missed-call-autotext.js tenant path). Dark unless the platform
        // sender flag is on AND the company turned its own switch on.
        if (!fd.nbd && !callDoc.replyDraft && process.env.MISSED_CALL_AUTOTEXT_ENABLED === 'true' && TenantSender.flagOn(process.env)) {
          const auto = await MessagingControls.automationStatus(db, 'missedCallAutotext', 'sms', true);
          if (auto.enabled && (counts.autoTexted || 0) < auto.maxPerRun) {
            const r = await require('./missed-call-autotext').maybeAutoTextMissedCall({
              db, call: Object.assign({ id: docRef.id }, callDoc, thuLink ? { thursdayProjectionId: thuLink.projectionId } : {}), nowMs, tenantKey: fd.companyId, send: sendTenantAutoText, logger,
            });
            if (r.sent) counts.autoTexted = (counts.autoTexted || 0) + 1;
          }
        }
      } catch (e) {
        counts.failed++;
        finishedDay = false;
        logger.warn('call_center_file_failed', { fileId: f.id, err: e && e.message });
      }
    }
    return finishedDay;
  }

  // Newest first: the last RECENT_DAYS folders, today first; then the history
  // backlog in date order, stopping at the first day that isn't finished.
  const recentFrom = L.daysBefore(etYmd(nowMs), RECENT_DAYS - 1);
  const done = new Map();
  for (const day of scan.filter((d) => d.ymd >= recentFrom).reverse()) done.set(day.ymd, await fileDay(day));
  // Recordings loose in the top folder: re-listed every run; they never move the cursor.
  await fileDay({ id: root }, true);
  // A backfill (Cube ACR "Force backup", 2026-11-18) can create a day folder
  // dated before the cursor, which the scan above never reaches. Any day
  // folder CREATED in the last 2 days is read once more; it never moves the
  // cursor, and calls already filed are skipped as re-uploads.
  const scanned = new Set(scan.map((d) => d.id));
  for (const day of days) {
    const ymd = L.dayFolderDate(day.name);
    const created = Date.parse(day.createdTime || '');
    if (!ymd || ymd < floor || scanned.has(day.id) || !(created > nowMs - 2 * 86400000)) continue;
    await fileDay(day);
  }
  for (const day of scan.filter((d) => d.ymd < recentFrom)) {
    const fin = await fileDay(day);
    done.set(day.ymd, fin);
    if (live && !fin) break;
  }
  // Advance the cursor only past fully-filed days, in date order; today's
  // folder is always re-listed next run (Cube ACR keeps adding to it).
  if (live) for (const day of scan) { if (done.get(day.ymd)) cursor = day.ymd; else break; }

  await ref.set({
    folderId: root,
    cursorYmd: live ? cursor : (cfg.cursorYmd || null),
    // Recorded only by a live run, so a dry run never uses up the rescan.
    floorApplied: live ? floor : (cfg.floorApplied || null),
    lastRunAtMs: nowMs,
    lastRun: Object.assign({ live }, counts),
  }, { merge: true });
  return Object.assign({ state: live ? 'ingested' : 'dry_run' }, counts);
}

// ═══════════════════════════════════════════════════════════════════════
// Multi-tenant call feed (Call to Close P2, 2026-11-09; design §3.3, Q6)
// ═══════════════════════════════════════════════════════════════════════
//
// Another tenant's feed is integrations/callCenter_{companyId}
// (server-only: firestore.rules; written by hand by the platform admin):
//   { kind: 'callCenterTenant', companyId, enabled, ownerUid, folderId,
//     paused?, backfillFrom?, transcribeOnly? }   plus what the runs write
//   (cursorYmd, floorApplied, lastRun, lastTranscribe, providerOutage,
//   factsDay / factsUsed, txSynced, txSyncCursorMs / txSyncWant).
// It runs only when BOTH CALL_CENTER_MULTI_TENANT_ENABLED === 'true' AND
// enabled === true (L.tenantFeedGate), its owner owns the company
// (companies/{cid}.ownerId, or a solo owner whose company id is their uid),
// and its Drive folder id is nobody else's (not NBD's pinned folder, not
// another tenant config's, enabled or not). NBD's feed always runs first and
// is never a tenant. Before any other tenant is enabled, Jo's lawyer reviews
// recording and consent (Q6): this code changes nothing about who is
// recorded or where audio goes.

/** { feeds: [feed], refused: [{ companyId, reason }] } — the tenant feeds that may run now. */
async function loadTenantFeeds(db, { env } = {}) {
  const e = env || process.env;
  const out = { feeds: [], refused: [] };
  if (!L.multiTenantOn(e)) return out;
  const rows = [];
  (await db.collection('integrations').where('kind', '==', L.TENANT_FEED_KIND).get()).forEach((d) => rows.push({ id: d.id, cfg: d.data() || {} }));
  if (!rows.length) return out;
  const nbd = await db.doc(CONFIG).get();
  const nbdFolder = nbd.exists ? String((nbd.data() || {}).folderId || '') : '';
  const folders = new Map();
  for (const r of rows) { const f = r.cfg.folderId; if (typeof f === 'string' && f) folders.set(f, (folders.get(f) || 0) + 1); }
  for (const r of rows) {
    const g = L.tenantFeedGate({ env: e, docId: r.id, cfg: r.cfg, nbdOwner: OWNER });
    const refuse = (reason) => out.refused.push({ companyId: g.companyId || r.id, reason });
    if (!g.ok) { refuse(g.reason); continue; }
    const cid = r.cfg.companyId, owner = r.cfg.ownerUid, folder = r.cfg.folderId;
    // NBD's folder must be pinned first, or a tenant could name it unseen.
    if (!nbdFolder || folder === nbdFolder || folders.get(folder) > 1) { refuse('folder_conflict'); continue; }
    const co = await db.doc('companies/' + cid).get();
    const ownerId = co.exists ? (co.data() || {}).ownerId : null;
    if (co.exists ? ownerId !== owner : owner !== cid) { refuse('owner_mismatch'); continue; }
    const ps = await db.doc('companyProfile/' + cid).get();
    out.feeds.push({ nbd: false, owner, companyId: cid, configPath: 'integrations/' + r.id, folderId: folder, tenant: L.tenantPromptOf(ps.exists ? ps.data() : {}) });
  }
  return out;
}

// The global pause (integrations/callCenter.paused) stops every feed.
async function globallyPaused(db) {
  const s = await db.doc(CONFIG).get();
  return !!(s.exists && (s.data() || {}).paused === true);
}

/** Every enabled tenant's ingest pass, one after another; one tenant's failure never stops the next. */
async function runTenantIngest({ db, bucket, live, nowMs, env, log = logger }) {
  const { feeds, refused } = await loadTenantFeeds(db, { env });
  const out = { ran: 0, results: [], refused };
  if (!feeds.length || await globallyPaused(db)) return out;
  for (const feed of feeds) {
    try {
      const r = await runIngest({ db, bucket, live, nowMs, feed });
      out.ran++;
      out.results.push(Object.assign({ companyId: feed.companyId }, r));
    } catch (e) {
      out.results.push({ companyId: feed.companyId, state: 'failed' });
      log.warn('[callCenterIngest] tenant failed', { companyId: feed.companyId, err: e && e.message, code: e && (e.code || (e.response && e.response.status)) });
    }
  }
  return out;
}

/**
 * Every enabled tenant's transcription pass, after NBD's; a provider outage
 * stops the rest. nbdOutage: NBD's own pass just hit one (the provider
 * accounts are shared), so no tenant spends a request on them this run.
 */
async function runTenantTranscribe({ db, bucket, live, nowMs, env, nbdOutage, log = logger }) {
  if (nbdOutage) return { ran: 0, results: [], refused: [], skipped: 'provider_outage' };
  const { feeds, refused } = await loadTenantFeeds(db, { env });
  const out = { ran: 0, results: [], refused };
  if (!feeds.length || await globallyPaused(db)) return out;
  for (const feed of feeds) {
    try {
      const r = await runTranscribe({ db, bucket, live, nowMs, feed });
      out.ran++;
      out.results.push(Object.assign({ companyId: feed.companyId }, r));
      if (r && r.providerOutage) break;
    } catch (e) {
      out.results.push({ companyId: feed.companyId, state: 'failed' });
      log.warn('[callCenterTranscribe] tenant failed', { companyId: feed.companyId, err: e && e.message });
    }
  }
  return out;
}

/**
 * The feed a stored call belongs to, for "Transcribe now": NBD's for NBD's
 * calls (as before), a loaded tenant feed for an enabled tenant's, else null.
 */
async function feedForCall(db, call, env) {
  const c = call || {};
  if (c.userId === OWNER || c.companyId === OWNER) return NBD_FEED;
  if (!c.companyId) return null;
  const { feeds } = await loadTenantFeeds(db, { env: env || process.env });
  return feeds.find((f) => f.companyId === c.companyId) || null;
}

/**
 * Keeps the "Transcribe now" button in step with each tenant's switch: a
 * tenant whose feed may not run has txOff: true on its stored calls (the
 * button hides; callTranscribeNow refuses anyway), false again once it may.
 * Every tenant config is checked whatever the env gate says; NBD's calls are
 * never touched. txSynced on the config marks a tenant done.
 */
const TX_SYNC_MAX = 400;
async function syncTenantTxFlags({ db, env }) {
  const rows = [];
  (await db.collection('integrations').where('kind', '==', L.TENANT_FEED_KIND).get()).forEach((d) => rows.push({ id: d.id, cfg: d.data() || {} }));
  if (!rows.length) return { synced: 0, flagged: 0 };
  const live = new Set((await loadTenantFeeds(db, { env })).feeds.map((f) => f.companyId));
  const out = { synced: 0, flagged: 0 };
  for (const r of rows) {
    const cid = r.cfg.companyId, owner = r.cfg.ownerUid;
    if (typeof cid !== 'string' || !cid || cid === OWNER || r.id !== L.TENANT_FEED_PREFIX + cid || typeof owner !== 'string' || !owner || owner === OWNER) continue;
    const want = live.has(cid);
    if (r.cfg.txSynced === want) continue;
    // Newest first, one page a run; a full page leaves a cursor (the last
    // call's startedAtMs, for this direction of the switch) so the next run
    // moves on past it instead of re-reading the same page. startAt is
    // inclusive: a call sharing the boundary millisecond is read twice, never
    // skipped (one already in step costs a read, not a write).
    const cursor = r.cfg.txSyncWant === want && Number.isFinite(r.cfg.txSyncCursorMs) ? r.cfg.txSyncCursorMs : null;
    let qq = db.collection(COLLECTION).where('userId', '==', owner).where('status', '==', 'stored').orderBy('startedAtMs', 'desc');
    if (cursor !== null) qq = qq.startAt(cursor);
    const q = await qq.limit(TX_SYNC_MAX).get();
    const docs = [];
    q.forEach((d) => docs.push(d));
    for (const d of docs) {
      const c = d.data() || {};
      if (c.companyId !== cid || String(c.transcript || '').trim()) continue;
      if ((c.txOff === true) === !want) continue;
      await db.collection(COLLECTION).doc(d.id).set({ txOff: !want }, { merge: true });
      out.flagged++;
    }
    const lastMs = docs.length ? Number((docs[docs.length - 1].data() || {}).startedAtMs) : NaN;
    if (docs.length >= TX_SYNC_MAX && Number.isFinite(lastMs) && lastMs !== cursor) {
      await db.doc('integrations/' + r.id).set({ txSyncCursorMs: lastMs, txSyncWant: want }, { merge: true });
    } else {
      await db.doc('integrations/' + r.id).set({ txSynced: want, txSyncCursorMs: null, txSyncWant: null }, { merge: true });
      out.synced++;
    }
  }
  return out;
}

exports.callCenterIngest = onSchedule(
  { schedule: 'every 30 minutes', timeZone: 'America/New_York', timeoutSeconds: 540, memory: '1GiB', secrets: [TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER, ...ISV_SECRETS] },
  async () => {
    const db = getFirestore();
    const live = enabled();
    try {
      const r = await runIngest({ db, bucket: getStorage().bucket(), live, nowMs: Date.now() });
      logger.info('[callCenterIngest]', r);
      // Live, a missing or doubled "Cube ACR" folder returns normally but copies nothing.
      if (live && (r.state === 'not_shared' || r.state === 'ambiguous_folder')) softFail(new Error('callCenterIngest: ' + r.state));
    } catch (e) {
      // 403/404 before the folder is shared is the expected idle state.
      logger.warn('[callCenterIngest] failed', { err: e && e.message, code: e && (e.code || (e.response && e.response.status)) });
      // ...but only while the gate is off: live, a 403 means the pipeline is dead.
      softFail(e, { expected: live ? [] : [403, 404] });
    }
    // Call to Close P2: other tenants, after NBD's own pass (dark unless
    // CALL_CENTER_MULTI_TENANT_ENABLED === 'true' AND a config is enabled).
    try {
      const t = await runTenantIngest({ db, bucket: getStorage().bucket(), live, nowMs: Date.now(), env: process.env });
      if (t.ran || t.refused.length) logger.info('[callCenterIngest] tenants', t);
    } catch (e) {
      logger.warn('[callCenterIngest] tenants failed', { err: e && e.message });
    }
    try { await syncTenantTxFlags({ db, env: process.env }); } catch (e) { logger.warn('[callCenterIngest] tx flag sync failed', { err: e && e.message }); }
  }
);

// ═══════════════════════════════════════════════════════════════════════
// Stage 2 — transcript + AI notes (2026-10-01)
// ═══════════════════════════════════════════════════════════════════════
//
// Every 30 minutes: take stored calls, transcribe with Groq Whisper (the key
// and helper Voice Intelligence already use: free tier, 8 h audio/day), have
// Claude Haiku write the notes (summary, who promised what, a follow-up
// date), and file them:
//   phone_calls/{id}          status 'noted' + transcript + notes
//   leads/{id}/activity/cube-{id}   the customer timeline entry
//   leads/{id}/tasks/cube-{id}      ONE follow-up task, only when Jo promised
//                                   something or a follow-up date came out
// A call the model calls "personal" keeps no transcript, files nothing, and
// its CRM audio copy is deleted (the original stays in Jo's Drive) — unless
// the call is on a lead: then the audio is kept and the call waits as
// personal (personalSuggested) for a person's "It wasn't personal".
//
// Gate: CALL_CENTER_TRANSCRIBE_ENABLED=true runs the backlog (newest first,
// 12 a run, ≤ 7.5 h audio a day). With the gate OFF, only the ids on
// integrations/callCenter.transcribeOnly run — Jo's one-call test.
// The AI kill switch (integrations/killswitch) stops it too.

const { defineSecret } = require('firebase-functions/params');
const { SECRETS, secretValue } = require('./integrations/_shared');
const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const TRANSCRIBE_PER_RUN = 12;
const TRANSIENT_MAX = 6; // consecutive 5xx/overloaded failures of ONE call before it counts as the call's fault
const transcribeEnabled = () => process.env.CALL_CENTER_TRANSCRIBE_ENABLED === 'true';

let _deps = null;
function deps() {
  if (_deps) return _deps;
  const { transcribeGroqBuffer } = require('./integrations/voice-intelligence');
  return {
    transcribe: async (buffer, ext, companyId) => {
      // Groq refuses .amr/.3gp/.aac (Cube ACR): re-encoded to FLAC first.
      const p = await require('./call-audio-transcode').prepareForGroq(buffer, ext);
      // confidence: Whisper's per-segment avg_logprob, kept as the call's
      // segIndex (Call to Close P1: unsure quotes in the brief).
      return transcribeGroqBuffer({ buffer: p.buffer, mimeType: p.mimeType, filename: p.filename, timeoutMs: 300_000, feature: 'call-center-transcribe', confidence: true, companyId });
    },
    notes: claudeNotes,
    // callWatch's push sender (Jo's own devices; never a customer).
    push: (uid, title, body, data) => require('./push-functions').sendCustomNotification(uid, title, body, data),
  };
}

// Shared with text-inbox.js (textInboxNotes binds its own ANTHROPIC_API_KEY).
// 2026-11-25 (roadmap step 15): through functions/ai-client.js (the Anthropic
// SDK). The route is the feature (call-center-notes / -facts, text-notes,
// visit-notes, promise-cleanup), so the model, timeout and retries come from
// functions/ai-models.js; ai-client records the spend with the companyId.
// Every caller runs the one AI gate before its pass (gate: 'caller'). Errors
// keep their old shape ('anthropic 529: …', status, provider) for
// L.classifyProviderError.
async function claudeNotes({ system, prompt, feature, maxTokens, companyId }) {
  const r = await require('./ai-client').createMessage({
    route: feature || 'call-center-notes', system, messages: [{ role: 'user', content: prompt }],
    maxTokens, companyId, gate: 'caller', apiKey: secretValue(ANTHROPIC_API_KEY), log: logger,
  });
  const text = r.text;
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) throw new Error('notes: no JSON');
  return JSON.parse(m[0]);
}

async function createIfAbsent(ref, data) {
  try { await ref.create(data); return true; } catch (e) {
    if (e && (e.code === 6 || /already exists/i.test(e.message || ''))) return false;
    throw e;
  }
}

/** lastContactedAt / lastContactType / followUp on the lead (L.leadContactPatch). */
async function applyLeadContact({ db, leadId, lead, call, notes, todayYmd, nowMs }) {
  const p = L.leadContactPatch({ lead, call, notes, todayYmd, nowMs });
  if (!p) return false;
  const patch = {};
  if (p.lastContactedAtMs) { patch.lastContactedAt = Timestamp.fromMillis(p.lastContactedAtMs); patch.lastContactType = p.lastContactType; }
  if (p.followUp) patch.followUp = p.followUp;
  if (p.callNextStep) patch.callNextStep = p.callNextStep;
  await db.doc('leads/' + leadId).set(patch, { merge: true });
  return true;
}

/**
 * An urgent call → Jo's own push right away (2026-10-03), plus the bell
 * entry callWatch would have made. Once per call: urgentPushedAtMs on the
 * call doc is stamped only after the push went out, and callWatch skips a
 * call already told this way (call-watch-logic newNeeds). Same gate and
 * hours as callWatch (CALL_WATCH_ENABLED, 8 AM-8 PM ET) — outside them the
 * next callWatch run tells Jo instead. INTERNAL: never a customer.
 */
/** One number's label (companies/{OWNER}/contact_labels/{digits}) as { digits: label }; {} when none / unreadable (the safe direction: it surfaces). */
async function labelFor(db, phoneDigits, feed) {
  const dg = String(phoneDigits || '').replace(/\D/g, '').slice(-10);
  if (dg.length !== 10) return {};
  try {
    const s = await db.collection('companies').doc(feed ? feed.companyId : OWNER).collection('contact_labels').doc(dg).get();
    const x = s && s.exists ? (s.data() || {}) : null;
    return x && x.kind ? { [dg]: { kind: x.kind, policy: x.policy || '' } } : {};
  } catch (e) {
    logger.warn('call_center_urgent_label_read_failed', { err: e && e.message });
    return {};
  }
}

// A tenant feed's urgent call goes to that tenant's own owner (feed.owner).
// (Self-contained, no NBD_FEED: tests run this function's source alone.)
async function pushUrgent({ db, d, call, notes, leadName, nowMs, feed }) {
  const fd = feed || { nbd: true, owner: OWNER, companyId: OWNER };
  if (process.env.CALL_WATCH_ENABLED !== 'true' || typeof d.push !== 'function') return false;
  const W = require('./call-watch-logic');
  if (!W.inWatchHours(nowMs)) return false;
  // The SAME label rule callWatch and Home use (call-watch-logic callNeedsYou /
  // reasonFor, mirror of contact-labels-logic): a hidden PERSONAL number's urgent
  // call breaks through (tagged), a spam number's "urgent" does not, a quiet
  // number needs a promise / due callback. Not 'urgent' here -> callWatch decides.
  const labels = await labelFor(db, call.phoneDigits, fd);
  const row = Object.assign({}, call, { urgent: true, promises: notes && notes.promises, followUpDate: notes && notes.followUpDate, callType: (notes && notes.callType) || call.callType });
  const ctx = { labels };
  if (!W.callNeedsYou(row, nowMs, ctx) || W.reasonFor(row, nowMs, ctx) !== 'urgent') return false;
  const lb = W.labelOf(ctx, row);
  // The person card (audit F4, 2026-10-13): another call from the SAME person that
  // was already pushed as urgent today and is still open. A second urgent call from
  // that person does not buzz again - the open urgent call carries the ladder, and
  // its next re-tell names both ("+1 more call"). A failed read is not an excuse to
  // stay quiet: the push goes out as before. (Inline, not a helper: the delivery-
  // truth test slices this function's source.)
  let sib = null;
  if (call.leadId || String(call.phoneDigits || '').trim()) {
    try {
      const base = db.collection(COLLECTION).where('userId', '==', fd.owner);
      const snap = await (call.leadId ? base.where('leadId', '==', call.leadId) : base.where('phoneDigits', '==', call.phoneDigits)).limit(60).get();
      const today = W.etYmd(nowMs), key = W.callerKey(call);
      (snap.docs || []).forEach((doc) => {
        const c = Object.assign({}, doc.data(), { id: doc.id });
        if (c.id === call.id || W.callerKey(c) !== key || (!fd.nbd && c.companyId !== fd.companyId)) return;
        const at = W.toMs(c.urgentPushedAtMs);
        if (!at || c.urgentFoldedAtMs || W.etYmd(at) !== today) return;
        if (!W.callNeedsYou(c, nowMs, { labels })) return;          // handled / done / parked: a new need
        if (!sib || at > W.toMs(sib.urgentPushedAtMs)) sib = c;
      });
    } catch (e) {
      logger.warn('call_center_urgent_sibling_read_failed', { id: call.id, err: e && e.message });
      sib = null;
    }
  }
  if (sib) {
    // Folded: stamped as told (callWatch will not re-tell it as new), seeded at the
    // sibling's push time so the ladder climbs the two calls in step.
    try {
      await db.collection(COLLECTION).doc(call.id).set({ urgentPushedAtMs: sib.urgentPushedAtMs, urgentFoldedAtMs: nowMs, urgentFoldedInto: sib.id }, { merge: true });
    } catch (e) {
      logger.warn('call_center_urgent_fold_stamp_failed', { id: call.id, err: e && e.message });
      // Unstamped: callWatch sees it as a new urgent call at the next run and puts it on
      // the bell; the person card may fold the PUSH (its carrier's re-tell names it).
    }
    return false;
  }
  const msg = L.urgentPushText({ call, notes, leadName });
  if (lb && lb.policy === 'hide') {
    const kindName = { personal: 'Personal', other: 'Other', recruiter: 'Job seeker' }[lb.kind] || String(lb.kind).charAt(0).toUpperCase() + String(lb.kind).slice(1);
    msg.body = String(msg.body || '').slice(0, 160) + ' (' + kindName + ' · hidden number)';
  }
  const clickUrl = W.callCardUrl(call.id);
  try {
    const pr = await d.push(fd.owner, msg.title, msg.body, { type: 'call_watch', clickUrl, notificationId: 'call-urgent-' + call.id });
    // sendPushNotification RESOLVES {sent:0} for "no device on file" and for
    // "every token failed" (audit R2, 2026-10-12). That is not "told": leave
    // urgentPushedAtMs unset so the next callWatch run tells Jo again.
    if (pr && typeof pr === 'object' && pr.sent === 0) {
      logger.warn('call_center_urgent_push_reached_nobody', { id: call.id, failed: pr.failed || 0 });
      return false;
    }
    await db.collection(COLLECTION).doc(call.id).set({ urgentPushedAtMs: nowMs }, { merge: true });
    await db.collection('notifications').add({
      userId: fd.owner, type: 'call_watch', title: '📞 ' + msg.title, message: msg.body, priority: 'high',
      clickUrl, read: false, dismissed: false, createdAt: FieldValue.serverTimestamp(),
    });
    return true;
  } catch (e) {
    logger.warn('call_center_urgent_push_failed', { id: call.id, err: e && e.message });
    return false;
  }
}

// The stored "Looks like X" for a call on no customer (L.suggestLeadForCall:
// exactly one lead matches, or nothing). suggestCheckedAtMs marks it done.
function suggestionPatch(call, leads, nowMs) {
  const s = L.suggestLeadForCall(Object.assign({}, call, { leadId: null }), leads, { bySound: true });
  return { suggestedLeadId: s ? s.leadId : null, suggestedLeadName: s ? s.name : null, suggestedWhy: s ? s.why : null, suggestCheckedAtMs: nowMs, suggestRulesV: L.SUGGEST_RULES_VERSION };
}
const SUGGEST_BACKFILL_PER_RUN = 100;
// The noted calls on no customer, newest first — read once a run, shared by the
// facts re-extraction and the suggestion backfill. (Until 2026-12-26 this was 500
// calls in no order, so with 1,000+ waiting a recent one could be missed for good.)
async function unfiledNoted(db, feed) {
  const fd = feed || NBD_FEED;
  const q = await db.collection(COLLECTION).where('userId', '==', fd.owner).where('status', '==', 'noted').orderBy('startedAtMs', 'desc').limit(1000).get();
  const rows = [];
  // A Thursday call's projection (roadmap step 17C) is filed from the Thursday
  // inbox, so it gets no "Looks like X" suggestion here.
  q.forEach((d) => { const r = Object.assign({}, d.data() || {}, { id: d.id }); if (!r.leadId && (fd.nbd || inFeed(fd, r)) && !TPL.isProjection(r)) rows.push(r); });
  return rows;
}
async function backfillSuggestions({ db, nowMs, leads, rows, feed }) {
  const all = rows || await unfiledNoted(db, feed);
  // Unchecked, or checked under older rules (2026-10-03: Thumbtack rules, then caller facts).
  const todo = all.filter((v) => v.suggestRulesV !== L.SUGGEST_RULES_VERSION);
  if (!todo.length) return 0;
  const leadRows = leads || await ownerLeads(db, feed);
  const batch = todo.slice(0, SUGGEST_BACKFILL_PER_RUN);
  for (const c of batch) await db.collection(COLLECTION).doc(c.id).set(suggestionPatch(c, leadRows, nowMs), { merge: true });
  return batch.length;
}

// Caller facts for calls noted before the notes prompt asked for them
// (2026-10-03). Bounded: FACTS_PER_RUN a run and FACTS_DAY_CAP model calls
// a day (counted on integrations/callCenter factsDay / factsUsed, the same
// way the audio cap is), from the STORED transcript — never re-transcribed.
// factsV marks a call done, so a re-run never re-reads it; a call that
// fails twice is left alone. Each re-read call is re-scored at once.
const FACTS_PER_RUN = 20;
const FACTS_DAY_CAP = 150;
const FACTS_MAX_ATTEMPTS = 2;
async function reextractFacts({ db, d, rows, cfg, today, nowMs, getLeads, feed }) {
  const usedToday = (cfg && cfg.factsDay === today && Number(cfg.factsUsed)) || 0;
  const out = { reextracted: 0, failed: 0, aiCalls: 0, usedToday };
  const room = Math.min(FACTS_PER_RUN, FACTS_DAY_CAP - usedToday);
  if (room <= 0) return out;
  const todo = rows
    .filter((c) => (Number(c.factsV) || 0) < L.FACTS_VERSION && (Number(c.factsAttempts) || 0) < FACTS_MAX_ATTEMPTS)
    .sort((a, b) => (b.startedAtMs || 0) - (a.startedAtMs || 0));
  for (const c of todo) {
    if (out.aiCalls >= room) break;
    const ref = db.collection(COLLECTION).doc(c.id);
    if (!String(c.transcript || '').trim()) {
      // Nothing to read: marked done, no model call spent.
      const patch = { callerFacts: L.sanitizeCallerFacts(null), factsV: L.FACTS_VERSION };
      await ref.set(patch, { merge: true });
      Object.assign(c, patch);
      continue;
    }
    out.aiCalls++;
    try {
      const facts = L.sanitizeCallerFacts(await d.notes({ system: L.factsSystemFor((feed || NBD_FEED).tenant), prompt: L.buildFactsPrompt({ transcript: c.transcript }), feature: 'call-center-facts', companyId: (feed || NBD_FEED).companyId }));
      Object.assign(c, { callerFacts: facts, factsV: L.FACTS_VERSION });
      const sp = suggestionPatch(c, await getLeads(), nowMs);
      await ref.set(Object.assign({ callerFacts: facts, factsV: L.FACTS_VERSION, factsAtMs: nowMs }, sp), { merge: true });
      Object.assign(c, sp);
      out.reextracted++;
    } catch (e) {
      // Out of credit / bad key / provider down: the CALL did nothing wrong.
      // No strike (two would retire its facts for good); stop, the run reports it.
      const outage = L.classifyProviderError(e);
      if (outage) { out.outage = outage; out.aiCalls--; logger.warn('call_center_facts_provider_outage', { id: c.id, kind: outage.kind }); break; }
      out.failed++;
      c.factsAttempts = (Number(c.factsAttempts) || 0) + 1;
      await ref.set({ factsAttempts: c.factsAttempts, factsError: String((e && e.message) || e).slice(0, 300) }, { merge: true }).catch(() => {});
      logger.warn('call_center_facts_failed', { id: c.id, err: e && e.message });
      break; // the model is down or refusing: the next run tries again
    }
  }
  return out;
}

/**
 * A stored recording's bytes, without the library's streamed download.
 *
 * `file.download()` reads through createReadStream(), and inside it
 * teeny-request and @google-cloud/storage each pipe the SAME node-fetch
 * response body: one 300 KB download leaves 11 'error' and 11 'close'
 * listeners on that PassThrough, so every recording this job read logged two
 * MaxListenersExceededWarning lines (~500 a week, rising with call volume).
 * Reproduced on the Storage emulator 2026-10-04: 15 downloads → 30 warnings,
 * 15 distinct streams, each one ended and destroyed afterwards — fan-out per
 * file, not a stream kept across files, but noise that buries real warnings.
 *
 * So: one buffered, authenticated GET of the object's media URL through the
 * storage client's own auth (no stream at all). Where that client is absent
 * or points at a custom endpoint (the emulator, test fakes), read the stream
 * ourselves and END it — destroy() in `finally`, whatever happened — so a
 * download that throws half way never leaves its stream open. Plain
 * download() remains only for a fake that offers nothing else.
 */
async function readStoredAudio(bucket, path) {
  const file = bucket.file(path);
  const st = (file && file.storage) || (bucket && bucket.storage) || null;
  if (st && !st.customEndpoint && st.authClient && typeof st.authClient.request === 'function' && st.apiEndpoint) {
    const url = String(st.apiEndpoint).replace(/\/+$/, '') + '/storage/v1/b/' + encodeURIComponent(bucket.name)
      + '/o/' + encodeURIComponent(path) + '?alt=media';
    const res = await st.authClient.request({ url, method: 'GET', responseType: 'arraybuffer', retry: true });
    return Buffer.from(res.data);
  }
  if (file && typeof file.createReadStream === 'function') {
    const stream = file.createReadStream({ validation: false });
    const chunks = [];
    try {
      for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    } finally {
      if (!stream.destroyed && typeof stream.destroy === 'function') stream.destroy();
    }
    return Buffer.concat(chunks);
  }
  const [buf] = await file.download();
  return buf;
}

/**
 * One clear signal when the AI step is out for a reason only Jo can fix
 * (credit / key): a bell (one doc per ET day, so a rerun cannot double it) and
 * a push to his own devices, in watch hours, once a day. Never a customer.
 * Returns { alertedYmd, pushedYmd } for what actually happened today.
 */
async function alertProviderOutage({ db, d, outage, prev, today, nowMs }) {
  const out = {};
  const who = outage.provider === 'groq' ? 'Groq' : (outage.provider === 'anthropic' ? 'Anthropic' : 'AI provider');
  const fix = outage.kind === 'credit'
    ? who + ' credit problem - top up at ' + (outage.provider === 'groq' ? 'console.groq.com > Billing' : 'console.anthropic.com > Billing')
    : who + ' key problem - the API key was rejected, replace it in the Firebase secrets';
  const title = 'AI call notes are paused';
  const body = fix + '; calls are still recorded and listed.';
  const clickUrl = '/pro/dashboard.html#/calls';
  if (!prev || prev.alertedYmd !== today) {
    try {
      await db.collection('notifications').doc('ai-outage-' + today).set({
        userId: OWNER, type: 'ai_outage', title: '⚠ ' + title, message: body, priority: 'high',
        clickUrl, read: false, dismissed: false, createdAt: FieldValue.serverTimestamp(),
      });
      out.alertedYmd = today;
    } catch (e) { logger.warn('call_center_outage_bell_failed', { err: e && e.message }); }
  }
  if ((!prev || prev.pushedYmd !== today) && typeof d.push === 'function' && require('./call-watch-logic').inWatchHours(nowMs)) {
    try {
      const pr = await d.push(OWNER, title, body, { type: 'ai_outage', clickUrl, notificationId: 'ai-outage-' + today });
      // {sent:0} = no device reached: not "told", so the next run tries again.
      if (!(pr && typeof pr === 'object' && pr.sent === 0)) out.pushedYmd = today;
    } catch (e) { logger.warn('call_center_outage_push_failed', { err: e && e.message }); }
  }
  return out;
}

// The segment index for a fresh transcript (call-center-logic buildSegIndex);
// nothing for a reused one (its index was saved with it).
function segPatch(t, stored) {
  if (!t || !Array.isArray(t.segments)) return {};
  return { segIndex: L.buildSegIndex(t.segments, stored) };
}

// The transcribe lease (Call to Close P1, 2026-11-09). "Transcribe now"
// (call-transcribe-now.js) and this schedule can reach the same stored call
// at once. Each claims it first in one transaction: still 'stored', and no
// live lease at all (not even one with its own `by`: the same person's double
// tap, second tab or other card is a second run too), then
// `transcribeLease: { by, untilMs }`.
// Every write that ends the call's turn sets it back to null; a run that
// dies leaves it to expire. 15 min outlives both the scheduled run (540 s)
// and the callable (300 s), so a live lease always means a live run.
const TRANSCRIBE_LEASE_MS = 15 * 60 * 1000;
async function claimTranscribe(db, ref, nowMs, by) {
  return db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const c = s.exists ? (s.data() || {}) : null;
    if (!c || c.status !== 'stored') return null;
    const l = c.transcribeLease;
    if (l && Number(l.untilMs) > nowMs) return null;
    tx.set(ref, { transcribeLease: { by, untilMs: nowMs + TRANSCRIBE_LEASE_MS } }, { merge: true });
    return c;
  });
}

/** One transcription pass. Exported for the integration test (stubbed deps). */
// `only: { id, by }` (callTranscribeNow) runs this one call through the same
// steps, inside the same day allowance and capture-off rule, and skips the
// backfills and the run record (lastTranscribe stays the schedule's).
// `feed` (Call to Close P2): a tenant feed from loadTenantFeeds; NBD's when
// absent. A tenant keeps its own queue, run record and outage state on its
// config doc; the day audio allowance (one Groq account) and the global
// pause stay on integrations/callCenter for every feed.
async function runTranscribe({ db, bucket, live, nowMs, only, feed }) {
  const fd = feed || NBD_FEED;
  const ref = db.doc(fd.configPath);
  const snap = await ref.get();
  const cfg = snap.exists ? snap.data() : {};
  if (cfg.paused === true) return { state: 'paused' };
  let gcfg = cfg;
  if (!fd.nbd) {
    const gs = await db.doc(CONFIG).get();
    gcfg = gs.exists ? (gs.data() || {}) : {};
    if (gcfg.paused === true) return { state: 'paused' };
  }
  const allowIds = only ? [] : (Array.isArray(cfg.transcribeOnly) ? cfg.transcribeOnly : []);
  if (!live && !allowIds.length) return { state: 'off' };
  // The one AI gate (functions/ai-gate.js aiGate, 2026-11-25): this feed's
  // tenant plan (fails closed) and the daily spend breaker, before any spend.
  const gate = await require('./ai-gate').aiGate(db, { companyId: fd.companyId, feature: 'call-center' });
  if (!gate.ok) {
    const gated = { state: 'gated', reason: gate.reason };
    // The scheduled pass still writes its run record, so pipeline-deadman /
    // pipeline-health see a pass that ran and was paused by the AI gate, not
    // a stalled job. A Transcribe-now run (`only`) never writes it.
    if (!only) {
      try { await ref.set({ lastTranscribeAtMs: nowMs, lastTranscribe: gated }, { merge: true }); }
      catch (e) { logger.warn('call_center_gated_record_failed', { err: e && e.message }); }
    }
    return gated;
  }

  const today = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const usedSec = (gcfg.audioSecDay === today && Number(gcfg.audioSecUsed)) || 0;
  const secLeft = L.dayAudioCapSec(gcfg.dayAudioCapHours) - usedSec;

  let candidates = [];
  if (only) {
    // The schedule only ever picks the owner's calls; so does this.
    const s = await db.collection(COLLECTION).doc(String(only.id)).get();
    if (s.exists && inFeed(fd, s.data() || {})) candidates = [Object.assign({}, s.data(), { id: s.id })];
  } else if (allowIds.length) {
    const snaps = await db.getAll(...allowIds.map((id) => db.collection(COLLECTION).doc(id)));
    candidates = snaps.filter((s) => s.exists && (fd.nbd || inFeed(fd, s.data() || {}))).map((s) => Object.assign({}, s.data(), { id: s.id }));
  } else {
    const q = await db.collection(COLLECTION).where('userId', '==', fd.owner).where('status', '==', 'stored')
      .orderBy('startedAtMs', 'desc').limit(TRANSCRIBE_PER_RUN * 3).get();
    q.forEach((d) => { const r = Object.assign({}, d.data(), { id: d.id }); if (fd.nbd || inFeed(fd, r)) candidates.push(r); });
  }
  // A number labeled personal + "stop copying and transcribing" after its call
  // was copied: never transcribe it. The stored audio is left exactly as it is
  // (only the status moves, so the queue stops seeing it).
  const labels = await CL.loadLabels(db, fd.companyId);
  // A number that became a customer after its label is never skipped (C-4).
  const anyCaptureOff = Object.keys(labels).some((k) => labels[k] && labels[k].capture === 'off');
  const leadIndex = anyCaptureOff ? L.buildPhoneIndex(await ownerLeads(db, fd)) : new Map();
  const kept = [];
  let captureOff = 0;
  for (const c of candidates) {
    if (!CL.captureOff(labels, c.phoneDigits, leadIndex.get(c.phoneDigits))) { kept.push(c); continue; }
    captureOff++;
    if (live) await db.collection(COLLECTION).doc(c.id).set({ status: 'personal', labelCapture: 'off', transcript: null, transcriptSaved: false }, { merge: true });
  }
  candidates = kept;
  const pick = L.pickToTranscribe(candidates, { live, allowIds, maxCount: only ? 1 : TRANSCRIBE_PER_RUN, secLeft });
  const out = { state: only ? 'now' : allowIds.length ? 'test' : 'live', picked: pick.length, noted: 0, personal: 0, failed: 0, tasks: 0, audioSec: 0 };
  if (captureOff) out.captureOff = captureOff;
  const d = deps();
  let leadsForSuggest = null;

  for (const picked of pick) {
    const callRef = db.collection(COLLECTION).doc(picked.id);
    // Claimed by the other path, or already done since the list was read.
    const fresh = await claimTranscribe(db, callRef, nowMs, only ? String(only.by) : 'schedule');
    if (!fresh) { out.leased = (out.leased || 0) + 1; continue; }
    const call = Object.assign({}, picked, fresh, { id: picked.id });
    let t = null;
    try {
      const reuse = call.transcriptSaved === true && String(call.transcript || '').trim();
      if (!reuse && (Number(call.sizeBytes) || 0) > L.GROQ_MAX_BYTES) {
        await callRef.set({ status: 'too_large', transcribeLease: null }, { merge: true });
        continue;
      }
      if (reuse) {
        // A previous run transcribed this call and only the notes step failed
        // (provider outage): never pay the transcriber twice.
        t = { text: String(call.transcript), durationSec: Number(call.durationSec) || 0 };
        out.reusedTranscripts = (out.reusedTranscripts || 0) + 1;
      } else {
        let buf;
        try { buf = await readStoredAudio(bucket, call.storagePath); } catch (se) { if (se && typeof se === 'object') se.notProvider = true; throw se; }
        t = await d.transcribe(buf, String(call.storagePath).split('.').pop(), fd.companyId);
        out.audioSec += Number(t.durationSec) || L.estimateAudioSec(call.sizeBytes);
      }

      let leadName = '';
      let leadDoc = null;
      if (call.leadId) {
        const ls = await db.doc('leads/' + call.leadId).get();
        if (ls.exists) { leadDoc = ls.data(); leadName = ((leadDoc.firstName || '') + ' ' + (leadDoc.lastName || '')).trim(); }
      }
      // A call on an existing lead never gets the model's "personal" verdict
      // applied (that deletes its CRM audio): it is held for review instead.
      const notes = L.sanitizeNotes(await d.notes({ system: L.notesSystemFor(fd.tenant), prompt: L.buildNotesPrompt({ call, transcript: t.text, leadName, tenant: fd.tenant }), feature: 'call-center-notes', companyId: fd.companyId }), { matched: !!leadDoc && leadDoc.deleted !== true && call.notPersonal !== true });
      // Jo said "it wasn't personal" (callCenterAction notpersonal): the
      // model's personal verdict is overridden; the call is filed as business.
      if (call.notPersonal === true && notes.callType === 'personal') notes.callType = 'other';
      const personal = notes.callType === 'personal';
      const stored = personal ? null : String(t.text || '').slice(0, 100000);
      await callRef.set(Object.assign({
        status: personal ? 'personal' : 'noted',
        transcript: stored,
        durationSec: Number(t.durationSec) || Number(call.durationSec) || null,
        summary: notes.summary,
        callType: notes.callType,
        promises: notes.promises,
        followUpDate: notes.followUpDate,
        urgent: notes.urgent,
        nextStep: notes.nextStep,
        callerFacts: notes.callerFacts,
        factsV: L.FACTS_VERSION,
        notedAtMs: nowMs,
        transcriptSaved: false,
        transcribeError: null,
        transcribeLease: null,
      }, notes.personalSuggested ? { personalSuggested: true } : {}, personal ? { segIndex: null } : segPatch(t, stored)), { merge: true });
      if (personal && notes.personalSuggested) {
        // On a lead (audit 2026-11-22): the verdict is only a suggestion. The
        // call waits as personal with its CRM audio kept (Play, "It wasn't
        // personal"); nothing is filed on the customer until a person says so.
        out.personal++;
        continue;
      }
      if (personal) {
        // Jo, 2026-10-01: a personal call keeps no CRM copy of its audio
        // either. The original recording stays in Jo's own Drive, so a
        // misjudged call is still recoverable there.
        try {
          await bucket.file(call.storagePath).delete({ ignoreNotFound: true });
          await callRef.set({ storagePath: null, audioRemoved: 'personal' }, { merge: true });
        } catch (e) {
          logger.warn('call_center_personal_audio_delete_failed', { id: call.id, err: e && e.message });
        }
        out.personal++;
        continue;
      }
      out.noted++;
      // Filed on a customer while it was being read (a tap, or onLeadNumberWrite): the
      // timeline entry and the task were left to this pass, so it needs the lead.
      if (!call.leadId) {
        try {
          const cur = (await callRef.get()).data();
          if (cur && cur.leadId) {
            const ls = await db.doc('leads/' + cur.leadId).get();
            if (ls.exists) { call.leadId = cur.leadId; leadDoc = ls.data(); leadName = ((leadDoc.firstName || '') + ' ' + (leadDoc.lastName || '')).trim(); }
          }
        } catch (e) { logger.warn('call_center_lead_recheck_failed', { id: call.id, err: e && e.message }); }
      }

      // After 'noted', nothing may fall into the catch below (J-052): it put a
      // transcribe error on a call that had succeeded, could stop the run, and
      // a noted call is never retried, so the customer's timeline entry and
      // follow-up task were lost for good.
      try {
        // An urgent call tells Jo now, not at the next 2-hourly callWatch.
        if (notes.urgent === true && !call.urgentPushedAtMs) {
          if (await pushUrgent({ db, d, call, notes, leadName, nowMs, feed: fd })) out.urgentPushed = (out.urgentPushed || 0) + 1;
        }

        // "Looks like X" (2026-10-03): a call on no customer gets its one
        // likely customer stored with it, so every call screen can offer
        // "File on X" in one tap. A suggestion only — never filed by itself.
        if (!call.leadId) {
          if (!leadsForSuggest) leadsForSuggest = await ownerLeads(db, fd);
          await callRef.set(suggestionPatch(Object.assign({}, call, { summary: notes.summary, transcript: t.text, callerFacts: notes.callerFacts }), leadsForSuggest, nowMs), { merge: true });
        }
      } catch (e) {
        logger.warn('call_center_after_noted_failed', { id: call.id, err: String((e && e.message) || e).slice(0, 200) });
      }

      if (call.leadId) {
        try {
          const full = Object.assign({}, call, { durationSec: Number(t.durationSec) || 0 });
          await db.doc('leads/' + call.leadId + '/activity/cube-' + call.id)
            .set(Object.assign(L.buildCallActivity({ call: full, notes, ownerUid: fd.owner, companyId: fd.nbd ? undefined : fd.companyId }), { createdAt: FieldValue.serverTimestamp() }));
          const task = L.buildFollowUpTask({ call: full, notes, leadId: call.leadId, ownerUid: fd.owner, todayYmd: today, nowMs });
          // A tenant's task carries its company, so its teammates' task list
          // (scoped by companyId) sees it; NBD's stays as it was.
          if (task && !fd.nbd) task.companyId = fd.companyId;
          // create(): a re-run must never un-tick a task Jo already completed.
          if (task && await TCT.createTaskIfAbsent(db, createIfAbsent, 'leads/' + call.leadId + '/tasks/cube-' + call.id, Object.assign(task, { createdAt: FieldValue.serverTimestamp() }))) out.tasks++;
          // The lead itself knows Jo talked to them (lastContactedAt, followUp).
          if (leadDoc && leadDoc.deleted !== true && await applyLeadContact({ db, leadId: call.leadId, lead: leadDoc, call, notes, todayYmd: today, nowMs })) out.leadsUpdated = (out.leadsUpdated || 0) + 1;
        } catch (e) {
          // Filing on the customer failed (a brief Firestore error): put the call
          // back to 'stored' with its transcript, so the next run files it again.
          // The timeline entry has a fixed id and the task is create-if-absent.
          // At most 3 tries, so a filing that can never work does not re-run the
          // notes every half hour; after that the call stays noted and is logged.
          const tries = (Number(call.refileCount) || 0) + 1;
          logger[tries > 3 ? 'error' : 'warn']('call_center_lead_filing_failed', { id: call.id, tries, err: String((e && e.message) || e).slice(0, 200) });
          if (tries <= 3) try {
            out.noted--;
            await callRef.set({ status: 'stored', transcriptSaved: true, transcript: String(t.text || '').slice(0, 100000), transcriptSavedAtMs: nowMs, refileReason: 'lead_filing_failed', refileCount: tries }, { merge: true });
          } catch (e2) {
            logger.error('call_center_lead_filing_rollback_failed', { id: call.id, err: String((e2 && e2.message) || e2).slice(0, 200) });
          }
        }
      }
    } catch (e) {
      // Groq's hourly/daily rate limit is about the account, not this call:
      // no strike, and stop the run (every later call would be refused too).
      // The next half-hourly run picks up where this one stopped.
      const errMsg = String((e && e.message) || e).slice(0, 300);
      // The transcript is the expensive half: if transcription succeeded and
      // only the notes step failed, keep it on the call (status stays
      // 'stored', so the call stays listed and eligible; a retry re-runs ONLY
      // the notes).
      const keepTranscript = t && t.text && call.transcriptSaved !== true
        ? Object.assign({ transcriptSaved: true, transcript: String(t.text).slice(0, 100000), transcriptSavedAtMs: nowMs, durationSec: Number(t.durationSec) || Number(call.durationSec) || null }, segPatch(t, String(t.text).slice(0, 100000)))
        : {};
      keepTranscript.transcribeLease = null;
      // A provider outage (Groq or Anthropic: out of credit, bad key, rate
      // limit, overloaded) is about the ACCOUNT, not this call: no strike, and
      // stop the run (every later call would be refused too). The next
      // half-hourly run picks up where this one stopped.
      // Only the transcriber / the model can be a provider outage: a Storage
      // read that 403s must not tell Jo to top up Anthropic.
      let outage = e && e.notProvider ? null : L.classifyProviderError(e);
      // A 5xx can be one poisoned file, not the provider: after TRANSIENT_MAX
      // in a row it is the call's fault after all (a strike), so one bad call
      // can never hold the whole line forever. Credit/auth/429 are account-level.
      const transientFails = (Number(call.transientFails) || 0) + (outage && outage.kind === 'overloaded' ? 1 : 0);
      if (outage && outage.kind === 'overloaded' && transientFails >= TRANSIENT_MAX) outage = null;
      if (outage) {
        if (outage.kind === 'overloaded') keepTranscript.transientFails = transientFails;
        out.providerOutage = outage;
        if (outage.kind === 'rate_limit') out.rateLimited = true;
        await callRef.set(Object.assign({ transcribeError: errMsg, providerOutageAtMs: nowMs }, outage.kind === 'rate_limit' ? { rateLimitedAtMs: nowMs } : {}, keepTranscript), { merge: true }).catch((we) => logger.warn('call_center_outage_write_failed', { id: call.id, err: we && we.message }));
        logger.warn('call_center_transcribe_provider_outage', { id: call.id, kind: outage.kind, provider: outage.provider, noted: out.noted });
        break;
      }
      out.failed++;
      await callRef.set(Object.assign({ transcribeAttempts: (Number(call.transcribeAttempts) || 0) + 1, transcribeError: errMsg }, keepTranscript), { merge: true }).catch((we) => logger.warn('call_center_strike_write_failed', { id: call.id, err: we && we.message }));
      logger.warn('call_center_transcribe_failed', { id: call.id, err: e && e.message });
    }
  }

  // Calls noted before suggestions existed get theirs, a batch a run.
  // Older calls get caller facts re-read (bounded, see reextractFacts) and
  // are re-scored.
  let factsUsed = null;
  if (live && !only && !allowIds.length && !out.providerOutage) {
    try {
      const rows = await unfiledNoted(db, fd);
      const getLeads = async () => (leadsForSuggest = leadsForSuggest || await ownerLeads(db, fd));
      try {
        const f = await reextractFacts({ db, d, rows, cfg, today, nowMs, getLeads, feed: fd });
        out.factsReextracted = f.reextracted;
        if (f.failed) out.factsFailed = f.failed;
        factsUsed = f.usedToday + f.aiCalls;
        if (f.outage) out.providerOutage = f.outage;
        else if (f.reextracted > 0) out.aiWorked = true;
      } catch (e) { logger.warn('call_center_facts_backfill_failed', { err: e && e.message }); }
      out.suggested = await backfillSuggestions({ db, nowMs, leads: leadsForSuggest, rows, feed: fd });
    } catch (e) { logger.warn('call_center_suggest_backfill_failed', { err: e && e.message }); }
  }

  // Provider outage (2026-10-13): say so, once a day, in words Jo can act on;
  // clears itself on the first run whose AI step works again.
  const outage = out.providerOutage || null;
  if (outage) out.state = 'provider_outage';
  const prevOutage = (cfg && cfg.providerOutage) || null;
  const outagePatch = {};
  if (outage) {
    const same = prevOutage && prevOutage.kind === outage.kind && prevOutage.provider === outage.provider;
    // The provider accounts are NBD's: only NBD's feed tells Jo (a tenant's run records it).
    const al = outage.needsAction && fd.nbd ? await alertProviderOutage({ db, d, outage, prev: prevOutage, today, nowMs }) : {};
    outagePatch.providerOutage = {
      provider: outage.provider, kind: outage.kind, reason: outage.reason, needsAction: outage.needsAction,
      sinceMs: (same && prevOutage.sinceMs) || nowMs, lastAtMs: nowMs,
      alertedYmd: al.alertedYmd || (prevOutage && prevOutage.alertedYmd) || null,
      pushedYmd: al.pushedYmd || (prevOutage && prevOutage.pushedYmd) || null,
    };
  } else if (prevOutage && (out.noted > 0 || out.personal > 0 || out.aiWorked === true)) {
    outagePatch.providerOutage = null;
    out.outageCleared = true;
  }
  // The day's audio seconds are added in a transaction on what is stored NOW,
  // not on the usedSec read at the start: a Transcribe-now tap and the
  // schedule can overlap, and each must keep the other's seconds.
  const audioRef = fd.nbd ? ref : db.doc(CONFIG);
  await db.runTransaction(async (tx) => {
    const cur = await tx.get(audioRef);
    const c = cur.exists ? (cur.data() || {}) : {};
    const base = (c.audioSecDay === today && Number(c.audioSecUsed)) || 0;
    tx.set(audioRef, { audioSecDay: today, audioSecUsed: base + out.audioSec }, { merge: true });
  });
  const patch = Object.assign({}, only ? {} : { lastTranscribeAtMs: nowMs, lastTranscribe: out }, outagePatch);
  if (factsUsed !== null) Object.assign(patch, { factsDay: today, factsUsed });
  // The one-call test runs once: clear the ids it handled.
  if (allowIds.length) patch.transcribeOnly = allowIds.filter((id) => !pick.some((c) => c.id === id));
  await ref.set(patch, { merge: true });
  return out;
}

exports.callCenterTranscribe = onSchedule(
  { schedule: 'every 30 minutes', timeZone: 'America/New_York', timeoutSeconds: 540, memory: '1GiB', secrets: [SECRETS.GROQ_API_KEY, ANTHROPIC_API_KEY] },
  async () => {
    let nbdOutage = null;
    try {
      if (await require('./integrations/killswitch').isAiDisabled()) { logger.info('[callCenterTranscribe] AI kill switch on'); return; }
      const r = await runTranscribe({ db: getFirestore(), bucket: getStorage().bucket(), live: transcribeEnabled(), nowMs: Date.now() });
      nbdOutage = (r && r.providerOutage) || null;
      logger.info('[callCenterTranscribe]', r);
    } catch (e) {
      logger.warn('[callCenterTranscribe] failed', { err: e && e.message });
      softFail(e);
    }
    // Call to Close P2: other tenants, after NBD's own pass, inside the same
    // day audio allowance (dark unless the env gate AND a config say so).
    try {
      const t = await runTenantTranscribe({ db: getFirestore(), bucket: getStorage().bucket(), live: transcribeEnabled(), nowMs: Date.now(), env: process.env, nbdOutage });
      if (t.ran || t.refused.length || t.skipped) logger.info('[callCenterTranscribe] tenants', t);
    } catch (e) {
      logger.warn('[callCenterTranscribe] tenants failed', { err: e && e.message });
    }
  }
);

// ═══════════════════════════════════════════════════════════════════════
// Stage 3 — the "you said you'd…" sweep (2026-10-01)
// ═══════════════════════════════════════════════════════════════════════
// 07:15 and 15:15 ET: one email to Jo (users/{owner}.email) listing open
// promises from Jo's calls (call-center-logic.js collectSweepItems). Nothing
// open → nothing sent. DRY-RUN (logs counts) unless
// CALL_CENTER_SWEEP_ENABLED=true. Internal mail only — never a homeowner.

const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const EMAIL_FROM = defineSecret('EMAIL_FROM');
const sweepEnabled = () => process.env.CALL_CENTER_SWEEP_ENABLED === 'true';

// The open "you said you'd…" items, uncapped — ONE source for the email and
// the Call Center deck (callPromisesList), so the two can't disagree.
async function gatherSweep({ db, nowMs }) {
  const today = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const calls = [];
  const q = await db.collection(COLLECTION).where('userId', '==', OWNER).where('status', '==', 'noted')
    .orderBy('startedAtMs', 'desc').limit(300).get();
  q.forEach((d) => calls.push(Object.assign({}, d.data(), { id: d.id })));
  // Texts (textInboxNotes): a texted promise counts like a spoken one.
  const tq = await db.collection('phone_text_days').where('userId', '==', OWNER).where('status', '==', 'noted')
    .orderBy('startedAtMs', 'desc').limit(300).get();
  tq.forEach((d) => calls.push(Object.assign({}, d.data(), { id: d.id, channel: 'text' })));
  const withLead = calls.filter((c) => c.leadId);
  const tasksByCallId = new Map();
  if (withLead.length) {
    // A Thursday call's task is thursday-<blandId> (thursday-projection-logic followUpTaskId).
    const snaps = await db.getAll(...withLead.map((c) => db.doc('leads/' + c.leadId + '/tasks/' + require('./thursday-projection-logic').followUpTaskId(c))));
    snaps.forEach((s, i) => { if (s.exists) tasksByCallId.set(withLead[i].id, s.data()); });
  }
  const listed = L.collectSweepItems({ calls, tasksByCallId, nowMs, todayYmd: today });
  // A Thursday call and the Cube row of the same call (roadmap step 17C,
  // linked with mergedInto): one row, the kept side's, when both are listed.
  const listedIds = new Set(listed.map((i) => i.callId));
  const hiddenLink = new Set(calls.filter((c) => c.mergedInto && listedIds.has(c.mergedInto) && (TPL.isProjection(c) || TPL.isProjectionId(c.mergedInto))).map((c) => c.id));
  const items = listed.filter((i) => !hiddenLink.has(i.callId));
  // "No customer on file": suggest the one existing customer the call is
  // probably about (L.suggestLeadForCall — unique matches only).
  const nofile = items.filter((i) => i.kind === 'nofile' && i.channel === 'call');
  if (nofile.length) {
    const leads = [];
    const ls = await db.collection('leads').where('userId', '==', OWNER).get();
    ls.forEach((d) => { const v = d.data() || {}; leads.push({ id: d.id, firstName: v.firstName, lastName: v.lastName, address: v.address, deleted: v.deleted, archived: v.archived, source: v.source }); });
    const byId = new Map(calls.map((c) => [c.id, c]));
    for (const it of nofile) {
      const s = L.suggestLeadForCall(byId.get(it.callId), leads, { bySound: true });
      if (s) it.suggest = s;
    }
  }
  const counts = { items: items.length, urgent: items.filter((i) => i.kind === 'urgent').length, due: items.filter((i) => i.kind === 'due').length, nofile: items.filter((i) => i.kind === 'nofile').length,
    newLeads: items.filter((i) => i.kind === 'nofile' && i.callType === 'lead' && !i.suggest).length };
  return { today, items, counts };
}

/**
 * gatherSweep + the promise TASKS due today or earlier (2026-10-13, audit F1):
 * what the morning brief and the 15:15 email list. One row per PERSON (a
 * person with an open call and a due promise is one row). `promiseCheckFailed`
 * is true when the task read failed - callers say "could not check", never
 * "nothing due". The deck (callPromisesList) keeps plain gatherSweep: its rows
 * are calls it can swipe through callCenterAction.
 */
async function gatherSweepWithPromises({ db, nowMs }) {
  const base = await gatherSweep({ db, nowMs });
  const PC = require('./promise-channel');
  const PCL = require('./promise-channel-logic');
  const labels = await CL.loadLabels(db, OWNER);
  const pr = await PC.readDuePromisePeople({ db, owner: OWNER, nowMs, labels });
  const items = PCL.mergeSweep(base.items, pr.people);
  const counts = Object.assign({}, base.counts, { items: items.length, promises: pr.people.length });
  // F6: unlabelled numbers that keep calling are bell-only (never pushed), so the
  // brief / email carries ONE summary line for them. A failed read says so.
  let quietLines = [];
  try {
    const W = require('./call-watch-logic');
    const q = await db.collection(COLLECTION).where('userId', '==', OWNER).where('startedAtMs', '>=', nowMs - 36 * 3600000)
      .orderBy('startedAtMs', 'desc').limit(300).get();
    const rows = [];
    // A Thursday call's projection is not a Cube call (callWatch skips it too).
    q.forEach((d) => { const r = Object.assign({}, d.data(), { id: d.id }); if (!TPL.isProjection(r)) rows.push(r); });
    const ctx = Object.assign(W.reachIndex(rows), { labels });
    quietLines = PV.quietNumberLines(PV.quietNumbers(rows, nowMs, W.callNeedsYou, ctx), false);
  } catch (e) {
    logger.warn('[callCenterSweep] repeat-number summary read failed', { err: e && e.message });
    quietLines = PV.quietNumberLines([], true);
  }
  return { today: base.today, items, counts, promiseCheckFailed: pr.failed, quietLines };
}

/**
 * The digest signature doc: what the last brief / sweep email listed (audit F7).
 * `keys` (2026-12-10) is one short key per listed item (ids and promise-text
 * hashes only, never a name or number): what the 15:15 email compares against to
 * list only what is new since, instead of the whole standing list again.
 */
const DIGEST_SIG_DOC = 'integrations/digestSig';
async function stampDigest(db, items, nowMs, by) {
  try { await db.doc(DIGEST_SIG_DOC).set({ ymd: PV.etYmd(nowMs), sig: PV.digestSig(items), keys: PV.digestKeys(items), n: items.length, atMs: nowMs, by }, { merge: false }); }
  catch (e) { logger.warn('[digest] signature stamp failed (the next digest will send)', { err: e && e.message }); }
}

async function runSweep({ db, live, nowMs, send, slot, absorbed }) {
  // One morning email (2026-10-04): the 07:15 list rides in the 06:45 brief
  // when it absorbs this email (morning-brief-absorb.js). 15:15 always sends.
  if (slot === 'am' && absorbed) return { state: 'absorbed' };
  const user = await db.collection('users').doc(OWNER).get();
  const email = user.exists ? String((user.data() || {}).email || '') : '';
  const { today, items, counts, promiseCheckFailed, quietLines } = await gatherSweepWithPromises({ db, nowMs });
  // A failed promise-task read is never "nothing": say so (the email carries the warning).
  if (!items.length && !promiseCheckFailed) return Object.assign({ state: 'nothing' }, counts);
  if (!live) return Object.assign({ state: 'dry_run' }, counts);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Object.assign({ state: 'no_email' }, counts);
  // The 15:15 email lists only what is NEW since the last brief / sweep (a key it
  // has not listed before) or DUE TODAY, never the standing list again (Jo,
  // 2026-12-10; before it was skipped only when the whole list matched the same
  // day's). Nothing new and nothing due: no email, and the stamp is refreshed to
  // what is open now, so an item that leaves the list and comes back reads as new
  // (a run with nothing open at all leaves the stamp as it was). A warning (the task
  // read failed) lists everything and never stamps; a failed or keyless stamp read
  // falls back to the last 24 h of calls plus what is due today (PV.sweepFresh).
  let list = items;
  let fresh = null;
  if (slot === 'pm' && !promiseCheckFailed && items.length) {
    let last = null;
    try { const s = await db.doc(DIGEST_SIG_DOC).get(); last = s && s.exists ? s.data() : null; }
    catch (e) { logger.warn('[callCenterSweep] digest signature read failed (listing the last 24h)', { err: e && e.message }); }
    const f = PV.sweepFresh({ last, items, todayYmd: today, nowMs });
    if (!f.fresh.length) {
      await stampDigest(db, items, nowMs, 'sweep-' + slot);
      return Object.assign({ state: 'unchanged' }, counts);
    }
    list = f.fresh;
    fresh = { openTotal: items.length };
  }
  const mail = L.buildSweepEmail({ items: list, todayYmd: today, slot, promiseCheckFailed, quietLines, fresh });
  await send({ to: email, subject: SystemMail.systemSubject(mail.subject), html: mail.html, text: mail.text });
  if (!promiseCheckFailed) await stampDigest(db, items, nowMs, 'sweep-' + slot);
  return Object.assign({ state: 'sent' }, counts);
}

exports.callCenterSweep = onSchedule(
  { schedule: '15 7,15 * * *', timeZone: 'America/New_York', timeoutSeconds: 120, memory: '512MiB', maxInstances: 1, secrets: [RESEND_API_KEY, EMAIL_FROM] },
  async () => {
    try {
      const nowMs = Date.now();
      const hour = Number(new Date(nowMs).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }));
      const slot = hour >= 12 ? 'pm' : 'am';
      const db = getFirestore();
      const r = await runSweep({
        db, live: sweepEnabled(), nowMs, slot,
        absorbed: slot === 'am' && await require('./morning-brief-absorb').briefAbsorbs(db),
        send: async (m) => {
          const key = secretValue(RESEND_API_KEY);
          if (!key) throw new Error('no-resend-key');
          const { Resend } = require('resend');
          const { resendRejected, resendErrorMessage } = require('./resend-guard');
          // Email category: INTERNAL — Jo's own reminder, never a homeowner.
          const resp = await new Resend(key).emails.send({ from: SystemMail.systemFrom(secretValue(EMAIL_FROM) || 'NBD Pro <noreply@nobigdealwithjoedeal.com>', process.env), to: m.to, subject: m.subject, html: m.html, text: m.text });
          if (resendRejected(resp)) throw new Error('resend: ' + resendErrorMessage(resp));
        },
      });
      logger.info('[callCenterSweep]', r);
    } catch (e) {
      logger.warn('[callCenterSweep] failed', { err: e && e.message });
      softFail(e);
    }
  }
);

// ═══════════════════════════════════════════════════════════════════════
// callCenterAction — the Call Center screen's writes (phone_calls is
// server-written only). Same audience as thursdayCallAction: the call's
// owner, an admin, or company_admin / manager of the call's company;
// viewers and sales reps are refused.
//   handled / unhandled  — drop a call off (or back onto) the sweep
//   rescueDismiss / rescueUndismiss — off (or back onto) "Needs a next step"
//   attach {leadId}      — file the call on a customer in the same tenant:
//                          leadId + bucket 'customer', the caller's number
//                          onto the lead (blanks only), and — if the call is
//                          already noted — the timeline entry + follow-up task
//   merge {withId} / unmerge — Call to Close P2: mark two split calls as one
//                          (mergeAction below), and Undo
// ═══════════════════════════════════════════════════════════════════════
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const COMPANY_STAFF = ['company_admin', 'manager'];

// Test seam for notpersonal (Drive download + bucket).
let deps_ = {};

const TEXT_DAYS = 'phone_text_days';
const TEXTS = 'phone_texts';
const etToday = (nowMs) => new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const noteOf = (c) => ({ summary: c.summary || '', promises: Array.isArray(c.promises) ? c.promises : [], followUpDate: c.followUpDate || null, urgent: !!c.urgent, nextStep: c.nextStep || null });

// A tenant call's own company (Call to Close P2): NBD's calls keep the
// shape they always had (companyId = the owner uid, no companyId on a task).
const tenantCompanyOf = (call) => (call.userId && call.userId !== OWNER && call.companyId ? call.companyId : undefined);

function leadInCallTenant(lead, call) {
  return !!((lead.companyId && lead.companyId === call.companyId) || (lead.userId && lead.userId === call.userId));
}

// One call onto one lead: the call doc, and — for a noted call — the same
// timeline entry and create-only follow-up task the notes pass writes. Both
// ids are deterministic (cube-<callId>), so a repeat is a no-op.
// refiledFrom marks a call swept on by another call's attach (refileNumber);
// a direct filing clears it, so callBriefAuto treats only the sweep as one.
async function fileCallOnLead({ db, call, leadId, uid, nowMs, extra }) {
  await db.collection(COLLECTION).doc(call.id).set(Object.assign({
    leadId, bucket: 'customer', alternateLeadIds: [], attachedBy: uid, attachedAtMs: nowMs,
    suggestedLeadId: null, suggestedLeadName: null, suggestedWhy: null, refiledFrom: null,
  }, extra || {}), { merge: true });
  await fileNotesOnLead({ db, call, leadId, nowMs });
}
// The timeline entry and the task of a noted call. owed: the notes the task is made from (all of them unless given).
async function fileNotesOnLead({ db, call, leadId, nowMs, owed }) {
  if (call.status !== 'noted') return;
  const owner = call.userId || OWNER;
  const notes = noteOf(call);
  const companyId = tenantCompanyOf(call);
  await db.doc('leads/' + leadId + '/activity/cube-' + call.id)
    .set(Object.assign(L.buildCallActivity({ call, notes, ownerUid: owner, companyId }), { createdAt: FieldValue.serverTimestamp() }));
  const task = L.buildFollowUpTask({ call, notes: owed || notes, leadId, ownerUid: owner, todayYmd: etToday(nowMs), nowMs });
  if (task && companyId) task.companyId = companyId;
  if (task) await TCT.createTaskIfAbsent(db, createIfAbsent, 'leads/' + leadId + '/tasks/cube-' + call.id, Object.assign(task, { createdAt: FieldValue.serverTimestamp() }));
}

// A day of texts onto one lead, with the timeline entry + task text notes write.
async function fileTextDayOnLead({ db, day, leadId, uid, nowMs, extra }) {
  await db.collection(TEXT_DAYS).doc(day.id).set(Object.assign({ leadId, attachedBy: uid, attachedAtMs: nowMs }, extra || {}), { merge: true });
  if (day.status !== 'noted') return;
  const owner = day.userId || OWNER;
  const notes = noteOf(day);
  await db.doc('leads/' + leadId + '/activity/sms-' + day.id)
    .set(Object.assign(L.buildTextDayActivity({ day, notes, ownerUid: owner }), { createdAt: FieldValue.serverTimestamp() }), { merge: true });
  const task = L.buildTextDayTask({ day, notes, leadId, ownerUid: owner, todayYmd: etToday(nowMs), nowMs });
  if (task) await TCT.createTaskIfAbsent(db, createIfAbsent, 'leads/' + leadId + '/tasks/sms-' + day.id, Object.assign(task, { createdAt: FieldValue.serverTimestamp() }));
}

/**
 * Once a number joins a lead, every call, day of texts and text from that
 * number still on NO lead is filed on it too (2026-10-03: the ingest files a
 * call once and never looks again, so earlier calls from a new customer sat
 * unmatched forever). Same tenant only (the call's userId + companyId); a
 * call already on another lead is never moved. Idempotent: a second pass
 * finds nothing unfiled.
 */
async function refileNumber({ db, call, leadId, uid, nowMs, noted }) {
  const out = { calls: 0, textDays: 0, texts: 0 };
  const digits = String(call.phoneDigits || '');
  if (!/^\d{10}$/.test(digits) || !call.userId) return out;
  // A proxy number (on 3+ of the tenant's leads) identifies nobody: never
  // sweep everything from it onto one lead.
  const onLeads = new Set();
  for (const [f, v] of [['userId', call.userId], ['companyId', call.companyId]]) {
    if (!v) continue;
    (await db.collection('leads').where(f, '==', v).where('phoneDigits', '==', digits).get())
      .forEach((d) => { const row = d.data() || {}; if (row.deleted !== true && row.archived !== true) onLeads.add(d.id); });
  }
  if (onLeads.size >= L.PROXY_MIN_LEADS) return Object.assign(out, { proxy: true });
  const mine = (v) => v && !v.leadId && v.userId === call.userId && (v.companyId || null) === (call.companyId || null);
  const extra = { refiledFrom: call.id };
  // A Thursday call's projection (roadmap step 17C) is filed from the Thursday
  // inbox only (thursdayCallAction): sweeping it on here would be undone by
  // the next projection and leave a second timeline row and task behind.
  const cs = await db.collection(COLLECTION).where('userId', '==', call.userId).where('phoneDigits', '==', digits).get();
  for (const s of cs.docs) {
    const c = Object.assign({}, s.data(), { id: s.id });
    if (s.id === call.id || !mine(c) || TPL.isProjection(c)) continue;
    await fileCallOnLead({ db, call: c, leadId, uid, nowMs, extra });
    if (Array.isArray(noted) && c.status === 'noted') noted.push(c);
    out.calls++;
  }
  const ds = await db.collection(TEXT_DAYS).where('userId', '==', call.userId).where('phoneDigits', '==', digits).get();
  for (const s of ds.docs) {
    const d = Object.assign({}, s.data(), { id: s.id });
    if (!mine(d)) continue;
    await fileTextDayOnLead({ db, day: d, leadId, uid, nowMs, extra });
    out.textDays++;
  }
  // The texts themselves, so the customer page shows the thread and the
  // next notes pass keeps the day on this lead.
  const ts = await db.collection(TEXTS).where('userId', '==', call.userId).where('phoneDigits', '==', digits).get();
  const todo = ts.docs.filter((s) => mine(s.data()));
  for (let i = 0; i < todo.length; i += 400) {
    const b = db.batch();
    todo.slice(i, i + 400).forEach((s) => b.set(s.ref, { leadId, bucket: 'customer', alternateLeadIds: [] }, { merge: true }));
    await b.commit();
  }
  out.texts = todo.length;
  return out;
}

// attach: the call, the caller's number onto the lead (blanks only), then
// every other unfiled call / text from that number.
async function attachCallToLead({ db, call, lead, leadId, uid, nowMs }) {
  await fileCallOnLead({ db, call, leadId, uid, nowMs });
  // A forwarding line (many callers, one number): this call only. Its number is not
  // the customer's, and its other calls are other people's.
  if (/^\d{10}$/.test(String(call.phoneDigits || '')) && call.userId) {
    const same = await db.collection(COLLECTION).where('userId', '==', call.userId).where('phoneDigits', '==', call.phoneDigits).get();
    if (L.isRelayNumber(same.docs.map((d) => d.data()))) {
      if (call.status === 'noted') await applyLeadContact({ db, leadId, lead, call, notes: noteOf(call), todayYmd: etToday(nowMs), nowMs });
      return { phoneAdded: false, refiled: { calls: 0, textDays: 0, texts: 0, relay: true } };
    }
  }
  const patch = L.phonePatchForLead(lead, call.phoneDigits);
  if (patch) await db.doc('leads/' + leadId).set(Object.assign(patch, { updatedAt: FieldValue.serverTimestamp() }), { merge: true });
  const noted = call.status === 'noted' ? [call] : [];
  const refiled = await refileNumber({ db, call, leadId, uid, nowMs, noted });
  // "The CRM knows I called": the newest noted call among the attached one
  // and every re-filed one sets lastContactedAt / followUp (one write).
  const newest = noted.sort((a, b) => (Number(b.startedAtMs) || 0) - (Number(a.startedAtMs) || 0))[0];
  if (newest) await applyLeadContact({ db, leadId, lead, call: newest, notes: noteOf(newest), todayYmd: etToday(nowMs), nowMs });
  return { phoneAdded: !!patch, refiled };
}

/**
 * A number was put on a customer: the calls from it that sit on nobody go on that
 * customer (2026-12-26). The ingest looks a number up once, when the recording
 * arrives, so a customer added after the call stayed "No customer on file" until
 * somebody tapped "File on X". Links only what the number proves by itself:
 *   - the number is on exactly ONE live lead of the call's company;
 *   - it is not a forwarding line (L.isRelayNumber) and not labeled as anyone but a
 *     customer or prospect (a sub, a supplier, family);
 *   - the call may be linked at all (L.mayLinkByNumber), checked again as it is written.
 * No attachedBy: like an ingest match this is not a person's filing, so Call Brief
 * still asks. live: false counts and writes nothing.
 */
const LINK_LABELS = ['customer', 'prospect'];
async function linkWaitingCalls({ db, leadId, lead, numbers, nowMs, live = true, leads }) {
  const out = { linked: 0, held: {} };
  const companyId = (lead && (lead.companyId || lead.userId)) || '';
  if (!companyId || !lead || lead.deleted === true) return out;
  const today = etToday(nowMs);
  const hold = (why, n) => { out.held[why] = (out.held[why] || 0) + n; };
  let index = null, labels = null;
  const noted = [];
  for (const digits of numbers || []) {
    const all = [];
    (await db.collection(COLLECTION).where('companyId', '==', companyId).where('phoneDigits', '==', digits).get())
      .forEach((d) => all.push(Object.assign({}, d.data(), { id: d.id })));
    // A Thursday call's projection is filed from the Thursday inbox only (see refileNumber).
    const waiting = all.filter((c) => L.mayLinkByNumber(c, today) && !TPL.isProjection(c));
    if (!waiting.length) continue;
    if (L.isRelayNumber(all)) { hold('relay', waiting.length); continue; }
    if (!labels) labels = await CL.loadLabels(db, companyId);
    if (labels[digits] && !LINK_LABELS.includes(labels[digits].kind)) { hold('label', waiting.length); continue; }
    if (!index) index = L.buildPhoneIndex(leads || await ownerLeads(db, { nbd: companyId === OWNER, companyId, owner: waiting[0].userId }));
    const on = index.get(digits) || [];
    if (on.length !== 1 || on[0].id !== leadId) { hold('shared', waiting.length); continue; }
    for (const c of waiting) {
      if (!live) { out.linked++; continue; }
      const ref = db.collection(COLLECTION).doc(c.id);
      // Re-read as it is written: a tap may have filed it somewhere else meanwhile.
      const call = await db.runTransaction(async (tx) => {
        const s = await tx.get(ref);
        const cur = s.exists ? Object.assign({}, s.data(), { id: c.id }) : null;
        if (!L.mayLinkByNumber(cur, today)) return null;
        tx.set(ref, { leadId, bucket: 'customer', alternateLeadIds: [], suggestedLeadId: null, suggestedLeadName: null, suggestedWhy: null, linkedByNumberAtMs: nowMs }, { merge: true });
        return cur;
      });
      if (!call) continue;
      try {
        await fileNotesOnLead({ db, call, leadId, nowMs, owed: L.openNotes(call, noteOf(call)) });
      } catch (e) {
        // Not on the timeline = not linked: back to waiting, its card still offers it.
        await ref.set({ leadId: null, bucket: c.bucket || 'unknown', linkedByNumberAtMs: null }, { merge: true });
        logger.warn('call_link_by_number_failed', { id: c.id, err: e && e.message });
        hold('failed', 1);
        continue;
      }
      out.linked++;
      if (call.status === 'noted') noted.push(call);
    }
  }
  const newest = noted.sort((a, b) => (Number(b.startedAtMs) || 0) - (Number(a.startedAtMs) || 0))[0];
  if (newest) await applyLeadContact({ db, leadId, lead, call: newest, notes: L.openNotes(newest, noteOf(newest)), todayYmd: today, nowMs });
  return out;
}

// move: copy the timeline entry and task to the new lead first, then remove
// the old ones, then re-point the call — so a retry after any failure
// finishes the job (the call still names the old lead until the end).
async function moveCallToLead({ db, call, fromId, toId, to, uid, nowMs }) {
  const id = call.id;
  const oldAct = db.doc('leads/' + fromId + '/activity/cube-' + id);
  const oldTask = db.doc('leads/' + fromId + '/tasks/cube-' + id);
  const [a, t] = await Promise.all([oldAct.get(), oldTask.get()]);
  let activityMoved = false, taskMoved = false;
  if (a.exists) {
    await db.doc('leads/' + toId + '/activity/cube-' + id).set(Object.assign({}, a.data(), { movedFromLeadId: fromId }));
    activityMoved = true;
  } else if (call.status === 'noted') {
    await db.doc('leads/' + toId + '/activity/cube-' + id)
      .set(Object.assign(L.buildCallActivity({ call, notes: noteOf(call), ownerUid: call.userId || OWNER, companyId: tenantCompanyOf(call) }), { createdAt: FieldValue.serverTimestamp() }));
  }
  if (t.exists) {
    // A task filed before 2026-11-09 still copies the AI summary; the moved
    // copy drops it (Call to Close Q11: tasks are read by viewers too).
    await createIfAbsent(db.doc('leads/' + toId + '/tasks/cube-' + id), Object.assign({}, t.data(), typeof t.data().notes === 'string' ? { notes: L.scrubTaskSummary(t.data().notes) } : {}, { leadId: toId, movedFromLeadId: fromId, updatedAt: FieldValue.serverTimestamp() }));
    // Its call text (leads/{id}/task_call_text, Q11) goes with it.
    await TCT.moveSide(db, 'leads/' + fromId + '/tasks/cube-' + id, 'leads/' + toId + '/tasks/cube-' + id);
    taskMoved = true;
  }
  if (a.exists) await oldAct.delete();
  if (t.exists) await oldTask.delete();
  await moveBriefOff({ db, id, fromId, toId });
  const patch = L.phonePatchForLead(to, call.phoneDigits);
  if (patch) await db.doc('leads/' + toId).set(Object.assign(patch, { updatedAt: FieldValue.serverTimestamp() }), { merge: true });
  await db.collection(COLLECTION).doc(id).set({ leadId: toId, bucket: 'customer', alternateLeadIds: [], movedFromLeadId: fromId, movedBy: uid, movedAtMs: nowMs }, { merge: true });
  return { activityMoved, taskMoved, phoneAdded: !!patch };
}

// Call to Close P0 (2026-11-09): when a call leaves a customer, its Call
// Brief never stays on the wrong one (the new lead gets none until someone
// taps again), and what the brief put on the customer follows the call: the
// accepted summary note (activity/callbrief-<id>, written from the call's
// transcript) and the brief's promise tasks (promise-<id>-1..5), as they
// were. Copy first, then delete, so a retry finishes the job. The card's own
// promise-<id> (slot 0) is left as the move always left it.
async function moveBriefOff({ db, id, fromId, toId }) {
  const oldNote = db.doc('leads/' + fromId + '/activity/callbrief-' + id);
  const n = await oldNote.get();
  if (n.exists) {
    await createIfAbsent(db.doc('leads/' + toId + '/activity/callbrief-' + id), Object.assign({}, n.data(), { movedFromLeadId: fromId }));
    await oldNote.delete();
  }
  for (let slot = 1; slot <= 5; slot++) {
    const oldTask = db.doc('leads/' + fromId + '/tasks/promise-' + id + '-' + slot);
    const t = await oldTask.get();
    if (!t.exists) continue;
    await createIfAbsent(db.doc('leads/' + toId + '/tasks/promise-' + id + '-' + slot), Object.assign({}, t.data(), { leadId: toId, movedFromLeadId: fromId, updatedAt: FieldValue.serverTimestamp() }));
    await TCT.moveSide(db, 'leads/' + fromId + '/tasks/promise-' + id + '-' + slot, 'leads/' + toId + '/tasks/promise-' + id + '-' + slot);
    await oldTask.delete();
  }
  await db.doc('leads/' + fromId + '/call_briefs/' + id).delete();
}

// The role test at the top of callAction, for the OTHER call of a merge.
function mayActOn(auth, c) {
  const token = auth.token || {};
  const role = String(token.role || '');
  if (role === 'viewer') return false;
  const sameCompany = !!(token.companyId && c.companyId && token.companyId === c.companyId);
  return role === 'admin' || auth.uid === c.userId || (sameCompany && COMPANY_STAFF.includes(role));
}

// Call to Close P2 (2026-11-09): merging split calls (call-merge-logic.js).
// merge {withId}: two calls that look like one dropped-and-redialed call
// (MG.pairProblem, re-checked here on the stored docs) are marked: the
// earlier one is primary (mergedFrom = the other), the later one secondary
// (mergedInto = the primary). Nothing else on either doc changes: neither is
// deleted, no audio moves, notes / tasks / timeline rows stay. The primary's
// Call Brief then reads both transcripts (call-brief.js briefInput), so its
// transcript hash changes and the stored brief is redrafted on the next tap.
// A repeat is a no-op. unmerge: clears the marks on both (either id); a
// mark whose partner is gone or disagrees is cleared on the tapped call only.
// A filed redial's own brief (leads/{lead}/call_briefs/{redialId}) is
// deleted in the same transaction: it held half the call.
// Both run in one transaction that reads both docs, so two taps at once on a
// three-way split (merge A+B, merge B+C) cannot both commit: the second is
// re-run on fresh reads and refused as already merged.
async function mergeAction({ db, auth, call, action, data, nowMs }) {
  const ref = (id) => db.collection(COLLECTION).doc(id);
  const load = async (tx, id) => { const s = await tx.get(ref(id)); return s.exists ? Object.assign({}, s.data(), { id }) : null; };
  if (action === 'unmerge') {
    return db.runTransaction(async (tx) => {
      const me = await load(tx, call.id);
      if (!me) throw new HttpsError('not-found', 'Call not found.');
      const otherId = me.mergedInto || me.mergedFrom;
      if (!otherId) return { ok: true, unmerged: false };
      // A Thursday link (roadmap step 17C) pairs a cube_ row with a thursday_ projection.
      const other = MG.isCallId(otherId) || TPL.isProjectionId(otherId) ? await load(tx, String(otherId)) : null;
      const p = me.mergedFrom ? me : other;
      const s = me.mergedFrom ? other : me;
      if (!other || !MG.mergedTogether(p, s)) {
        // A mark with no partner that agrees (the other call was deleted, or
        // points elsewhere): clear this call's own mark, never the other's.
        tx.set(ref(me.id), MG.unmergePatch(auth.uid, nowMs), { merge: true });
        return { ok: true, unmerged: true, lone: true, primaryId: me.mergedFrom ? me.id : null, secondaryId: me.mergedFrom ? null : me.id };
      }
      if (!mayActOn(auth, other)) throw new HttpsError('permission-denied', 'Not your call.');
      tx.set(ref(p.id), MG.unmergePatch(auth.uid, nowMs), { merge: true });
      tx.set(ref(s.id), MG.unmergePatch(auth.uid, nowMs), { merge: true });
      return { ok: true, unmerged: true, primaryId: p.id, secondaryId: s.id };
    });
  }
  const withId = String((data && data.withId) || '');
  if (!MG.isCallId(withId)) throw new HttpsError('invalid-argument', 'Bad call id.');
  if (withId === call.id) throw new HttpsError('invalid-argument', 'A call cannot merge with itself.');
  return db.runTransaction(async (tx) => {
    const [me, other] = await Promise.all([load(tx, call.id), load(tx, withId)]);
    if (!me || !other) throw new HttpsError('not-found', 'Call not found.');
    if (!mayActOn(auth, other)) throw new HttpsError('permission-denied', 'Not your call.');
    const { primary, secondary } = MG.orderPair(me, other);
    if (MG.mergedTogether(primary, secondary)) return { ok: true, merged: false, already: true, primaryId: primary.id, secondaryId: secondary.id };
    const why = MG.pairProblem(primary, secondary);
    if (why) throw new HttpsError('failed-precondition', 'These do not look like one call: ' + why);
    const patch = MG.mergePatch(primary.id, secondary.id, auth.uid, nowMs);
    tx.set(ref(primary.id), patch.primary, { merge: true });
    tx.set(ref(secondary.id), patch.secondary, { merge: true });
    // A filed redial may already have its own brief (half the call). callBrief
    // refuses to redraft a merged redial, so delete it here rather than leave
    // a stale half brief an older client could still read (review 2026-11-09).
    const sLead = String(secondary.leadId || '');
    if (sLead && !sLead.includes('/')) tx.delete(db.doc('leads/' + sLead + '/call_briefs/' + secondary.id));
    return { ok: true, merged: true, primaryId: primary.id, secondaryId: secondary.id };
  });
}

// Keep the away-mode hand-back timeline row true once Jo clears the person
// (2026-10-13, functions/away-handback-settle.js). Best effort, never throws.
async function settleAway(db, call, auth, nowMs) {
  try {
    await require('./away-handback-settle').settleHandBackTimeline(db, call, { nowMs, byUid: auth && auth.uid, byName: auth && auth.token && auth.token.name });
  } catch (_) { /* the clearing action already succeeded */ }
}

const TWILIO_ROW_ACTIONS = ['handled', 'unhandled', 'snooze', 'unsnooze', 'outcome'];
const THURSDAY_ROW_ACTIONS = ['handled', 'unhandled', 'rescueDismiss', 'rescueUndismiss', 'taskDone', 'taskUndone', 'snooze', 'unsnooze', 'unmerge', 'outcome'];
// Handled on a Thursday call's projection is the Thursday inbox's "reviewed"
// too (review 2026-11-25): callWatch and away mode judge the call by
// thursday_calls.reviewed, and the projection carries reviewed back as
// handledAtMs. Same tenant only; a missing doc is skipped.
async function syncThursdayReviewed(db, call, auth, handled, nowMs) {
  const docId = String(call.thursdayDocId || '');
  if (!docId || docId.includes('/')) return;
  const ref = db.collection('thursday_calls').doc(docId);
  const s = await ref.get();
  const t = s.exists ? (s.data() || {}) : null;
  if (!t || (t.companyId || t.userId) !== (call.companyId || call.userId)) return;
  await ref.set({ reviewed: handled, reviewedBy: { uid: auth.uid, at: new Date(nowMs) } }, { merge: true });
}
// A call back tapped as the outcome (2026-12-29) uses the follow-up each kind of
// row already has: a "Call back" promise task on the customer, or the promise that
// rides on a call with no customer. A Thursday call moves its own follow-up task,
// or waits on its row until that day; so does a missed NBD-line call with no customer.
async function callBackOn({ db, auth, call, id, isThursday, isTwilio, dueYmd, nowMs }) {
  const today = etToday(nowMs);
  const bad = PR.dueProblem(dueYmd, today);
  if (bad) throw new HttpsError('invalid-argument', bad);
  const run = (d) => callAction({ db, auth, nowMs, data: Object.assign({ id }, d), fromOutcome: true });
  if (isThursday || (isTwilio && !call.leadId)) {
    const days = PR.daysBetween(today, dueYmd);
    if (days > 30) throw new HttpsError('invalid-argument', 'Pick a day in the next 30 days for this call.');
    return run(days ? { action: 'snooze', days } : { action: 'unsnooze' });
  }
  if (!call.leadId) {
    const p = call.promise && call.promise.kind === 'promise' ? call.promise : null;
    if (p && p.promiseKind !== 'callback' && p.done !== true) throw new HttpsError('failed-precondition', 'This call already has a promise on it. File it on a customer first, then add the call back.');
    return run({ action: 'promise', kind: 'callback', dueYmd });
  }
  const at = (n) => db.doc('leads/' + call.leadId + '/tasks/promise-' + id + (n ? '-' + n : ''));
  const snaps = await Promise.all([0, 1, 2, 3, 4, 5].map((n) => at(n).get()));
  const pick = CO.callbackSlot(snaps.map((s) => (s.exists ? s.data() || {} : null)));
  if (!pick) throw new HttpsError('failed-precondition', 'This call already has six promises. Add the call back on the customer page.');
  if (pick.slot && pick.edit) {
    await at(pick.slot).set({ dueDate: dueYmd, done: false, completedAt: null, outcome: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { ok: true, on: 'task', dueDate: dueYmd };
  }
  return run({ action: 'promise', kind: 'callback', dueYmd, slot: pick.slot, retyped: true });
}
// fromOutcome is set only by callBackOn, never from a request.
async function callAction({ db, auth, data, nowMs, fromOutcome }) {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  require('./crew-guard').assertNotCrew(auth.token);
  const id = String((data && data.id) || '');
  // cube_… = a phone call; txt_… = a day of texts (phone_text_days, 2026-10-02).
  const isText = /^txt_[0-9_]{10,40}$/.test(id);
  // thursday_… = a Thursday call's phone_calls projection (roadmap step 17C).
  const isThursday = /^thursday_[A-Za-z0-9_-]{6,128}$/.test(id);
  // twilio_CA… = a missed call the NBD Twilio line filed (twilio-line.js, 2026-12-01): no recording, so row-only actions.
  const isTwilio = /^twilio_CA[0-9a-fA-F]{32}$/.test(id);
  if (!isText && !isThursday && !isTwilio && !/^cube_[A-Za-z0-9_-]{5,120}$/.test(id)) throw new HttpsError('invalid-argument', 'Bad call id.');
  const ref = db.collection(isText ? 'phone_text_days' : COLLECTION).doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Call not found.');
  const call = Object.assign({}, snap.data(), { id });
  const token = auth.token || {};
  const role = String(token.role || '');
  if (role === 'viewer') throw new HttpsError('permission-denied', 'Your role is view-only.');
  const sameCompany = !!(token.companyId && call.companyId && token.companyId === call.companyId);
  if (!(role === 'admin' || auth.uid === call.userId || (sameCompany && COMPANY_STAFF.includes(role)))) {
    throw new HttpsError('permission-denied', 'Not your call.');
  }
  const action = String((data && data.action) || '');
  // A Thursday call is filed, moved and reprocessed from the Thursday inbox
  // (thursdayCallAction); here it takes only what touches the row itself or
  // its follow-up task, so its projection never drifts from thursday_calls.
  if (isThursday && !THURSDAY_ROW_ACTIONS.includes(action)) throw new HttpsError('failed-precondition', 'File or change a Thursday call from the Thursday inbox.');
  // A missed NBD-line call can be cleared or parked here; filing it, moving it or merging it
  // reads recording fields it does not have, so those stay on the customer page.
  if (isTwilio && !fromOutcome && !TWILIO_ROW_ACTIONS.includes(action)) throw new HttpsError('failed-precondition', 'A missed call from the NBD line can be marked handled or snoozed here.');
  if (action === 'handled' || action === 'unhandled') {
    const hp = { handledAtMs: action === 'handled' ? nowMs : null, handledBy: auth.uid };
    // J-043: "Nothing owed" is recorded (it used to look like any Handled), and
    // "Kept it" on a promise riding on the call closes that promise; Undo
    // (unhandled + reopenPromise) opens it again.
    const cp = call.promise && call.promise.kind === 'promise' ? call.promise : null;
    if (action === 'handled' && data && data.nothingOwed === true) hp.nothingOwedAtMs = nowMs;
    if (action === 'unhandled') hp.nothingOwedAtMs = null;
    if (cp && action === 'handled' && data && data.kept === true) hp.promise = Object.assign({}, cp, { done: true, outcome: 'kept', keptAtMs: nowMs });
    if (cp && action === 'unhandled' && data && data.reopenPromise === true) hp.promise = Object.assign({}, cp, { done: false, outcome: null, keptAtMs: null });
    await ref.set(hp, { merge: true });
    if (isThursday) await syncThursdayReviewed(db, call, auth, action === 'handled', nowMs);
    else if (!isText && TPL.isProjectionId(call.thursdayProjectionId)) {
      // A kept Cube card linked to a Thursday call: its Handled is that call's reviewed too.
      const ps = await db.collection(COLLECTION).doc(call.thursdayProjectionId).get();
      const proj = ps.exists ? Object.assign({}, ps.data(), { id: ps.id }) : null;
      if (proj && proj.cubeCallId === id) await syncThursdayReviewed(db, proj, auth, action === 'handled', nowMs);
    }
    await settleAway(db, call, auth, nowMs);
    // The lead's copy of this call's next step (callNextStep) follows Handled.
    if (call.leadId && !isThursday) {
      try {
        const ls = await db.doc('leads/' + call.leadId).get();
        const lead = ls.exists ? ls.data() : null;
        const ch = lead && lead.deleted !== true ? L.callNextStepAfterHandled({ lead, call: Object.assign({}, call, { id }), handled: action === 'handled', nowMs }) : null;
        if (ch === 'clear') await db.doc('leads/' + call.leadId).set({ callNextStep: FieldValue.delete() }, { merge: true });
        else if (ch && ch.set) await db.doc('leads/' + call.leadId).set({ callNextStep: ch.set }, { merge: true });
      } catch (e) {
        // Best effort: the call itself is handled either way; the board's copy
        // ages out after 30 days (next-step-logic.js) if this write failed.
        logger.warn('call_center_lead_step_sync_failed', { id, err: e && e.message });
      }
    }
    return { ok: true };
  }
  // One-tap outcome (2026-12-29, call-outcome-logic.js): what a person says
  // happened on the call. It never sends, never moves the customer's stage and
  // never marks the call handled, except a call back, which is a dated promise
  // like any other. Tapping another outcome replaces this one.
  if (action === 'outcome') {
    if (isText) throw new HttpsError('invalid-argument', 'Only Handled applies to texts.');
    const kind = String((data && data.outcome) || '');
    if (!CO.isOutcome(kind)) throw new HttpsError('invalid-argument', 'Pick how the call went.');
    const dueYmd = kind === 'callback' ? String((data && data.dueYmd) || '') : null;
    const followUp = kind === 'callback' ? await callBackOn({ db, auth, call, id, isThursday, isTwilio, dueYmd, nowMs }) : null;
    const callOutcome = { kind, atMs: nowMs, by: auth.uid, dueYmd };
    await ref.set({ callOutcome }, { merge: true });
    let contacted = 0;
    if (call.leadId) {
      try {
        const ls = await db.doc('leads/' + call.leadId).get();
        const lead = ls.exists ? ls.data() : null;
        contacted = lead && lead.deleted !== true && leadInCallTenant(lead, call) ? CO.contactAtMs({ lead, call, kind }) : 0;
        if (contacted) await db.doc('leads/' + call.leadId).set({ lastContactedAt: Timestamp.fromMillis(contacted), lastContactType: 'call' }, { merge: true });
      } catch (e) {
        contacted = 0; // the outcome is saved; only the "last contact" stamp is missing
        logger.warn('call_outcome_contact_stamp_failed', { id, err: e && e.message });
      }
    }
    return { ok: true, callOutcome, lastContactedAtMs: contacted || null, on: followUp ? followUp.on : null, handled: !!(followUp && followUp.taskId) };
  }
  // Call to Close P1 (2026-11-09): "Needs a next step" (the lost-lead rescue
  // list on the Call Center) — Dismiss takes one call off it, and only off
  // it: nothing else on the call, the customer or a task changes.
  if (action === 'rescueDismiss' || action === 'rescueUndismiss') {
    // The list holds calls only (call-rescue-logic.js skips texts).
    if (isText) throw new HttpsError('invalid-argument', 'Needs a next step holds calls only.');
    const on = action === 'rescueDismiss';
    await ref.set({ rescueDismissedAtMs: on ? nowMs : null, rescueDismissedBy: on ? auth.uid : null }, { merge: true });
    return { ok: true };
  }
  // The "Said you'd do" deck (2026-10-03). Done ticks the call's follow-up
  // task exactly as the customer page does (done + completedAt); Snooze
  // moves that task's due date, or — for a call with no customer/task —
  // parks the call itself (snoozeUntilYmd, read by collectSweepItems).
  // Each has an undo. Applies to calls and texts alike.
  if (action === 'taskDone' || action === 'taskUndone' || action === 'snooze' || action === 'unsnooze') {
    const taskRef = call.leadId && !isTwilio ? db.doc('leads/' + call.leadId + '/tasks/' + (isText ? 'sms-' + id : require('./thursday-projection-logic').followUpTaskId(call))) : null;
    const tSnap = taskRef ? await taskRef.get() : null;
    const task = tSnap && tSnap.exists ? tSnap.data() : null;
    const today = new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    if (action === 'taskDone' || action === 'taskUndone') {
      if (!task) throw new HttpsError('failed-precondition', 'This call has no follow-up task — mark it handled instead.');
      const done = action === 'taskDone';
      await taskRef.set({ done, completedAt: done ? FieldValue.serverTimestamp() : null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      // Mirror onto the call now (onCallTaskWrite does the same for a tick
      // anywhere else) so "needs you" drops the person straight away.
      await ref.set({ taskDone: done }, { merge: true });
      await settleAway(db, call, auth, nowMs);
      return { ok: true, done };
    }
    if (action === 'snooze') {
      const days = Math.round(Number(data && data.days));
      if (!(days >= 1 && days <= 30)) throw new HttpsError('invalid-argument', 'Snooze 1–30 days.');
      const until = L.addDaysYmd(today, days);
      if (task) {
        await taskRef.set({ dueDate: until, snoozedFromDue: task.snoozedFromDue || task.dueDate || today, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        // ALSO stamp the call itself (2026-10-13): Home, the ledger, the brief and
        // the away list read only the call row, so a snooze that moved nothing but
        // the task was invisible to them (audit F9a). One parked rule, one field:
        // call-watch-logic parkedUntil.
        await ref.set({ snoozeUntilYmd: until, snoozedBy: auth.uid }, { merge: true });
        return { ok: true, until, on: 'task' };
      }
      await ref.set({ snoozeUntilYmd: until, snoozedBy: auth.uid }, { merge: true });
      return { ok: true, until, on: 'call' };
    }
    // unsnooze
    if (task && task.snoozedFromDue) {
      await taskRef.set({ dueDate: task.snoozedFromDue, snoozedFromDue: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      await ref.set({ snoozeUntilYmd: null }, { merge: true });
      return { ok: true, on: 'task' };
    }
    await ref.set({ snoozeUntilYmd: null }, { merge: true });
    return { ok: true, on: 'call' };
  }
  // Promise capture (2026-10-12; documentation/projects/PROMISE-CAPTURE-2026-10-12.md).
  // Handling a call asks what Jo owes: one chip (Call back / Send estimate /
  // Text by 5pm / Order materials / Check on permit / Waiting on them) and a
  // date become a dated task on the customer (promise-<callId>, so a double
  // tap writes once and choosing again from the call edits it). The call is
  // marked handled and its generic cube-/sms- follow-up task is retired as
  // superseded, so the person is not owed twice. A call filed on no customer
  // has no lead to hang a task on: the promise rides on the call doc
  // (promise{} + followUpDate, the rule needs-you already reads) and the call
  // stays unhandled. "Nothing owed" is the plain 'handled' action.
  if (action === 'promise') {
    const today = etToday(nowMs);
    const kind = String((data && data.kind) || '');
    // Call to Close P0 (2026-11-09, design §4.3): an optional slot 0-5 so one
    // call can carry several promises (the Call Brief sheet's Add buttons).
    // 0 or absent is today's promise-<callId>, byte-identical; n > 0 writes
    // promise-<callId>-<n> and never retires the generic task. A slot > 0 is
    // create-only: it never edits, replaces or reopens a task already there
    // (review 2026-11-09), so a brief Add cannot overwrite a promise.
    const rawSlot = data && data.slot;
    const slot = rawSlot == null || rawSlot === '' ? 0 : Number(rawSlot);
    if (!(Number.isInteger(slot) && slot >= 0 && slot <= 5)) throw new HttpsError('invalid-argument', 'Bad promise slot.');
    const built = PR.buildTask({
      kind, dueYmd: data && data.dueYmd ? String(data.dueYmd) : '', why: data && data.why, todayYmd: today,
      dueBy: data && data.dueBy, endOfDay: data && data.endOfDay,
      uid: auth.uid, source: isText ? 'text' : 'call', sourceCallId: id,
      waitingOn: data && data.waitingOn, waitingDays: data && data.waitingDays,
    });
    if (built.error) throw new HttpsError('invalid-argument', built.error);
    if (call.leadId) {
      const leadId = String(call.leadId);
      const ls = await db.doc('leads/' + leadId).get();
      const lead = ls.exists ? ls.data() : null;
      if (!lead || lead.deleted === true) throw new HttpsError('not-found', 'Customer not found.');
      if (!leadInCallTenant(lead, call)) throw new HttpsError('permission-denied', 'That customer is not in your company.');
      // Call to Close P2 (2026-11-09): a brief promise whose date was hard
      // to hear (retype) starts empty in the sheet. A slot 1-5 Add (the
      // sheet's) with a date EQUAL to that heard-as date is refused unless
      // the client says the person typed it (retyped: true). Honour-based,
      // as callBriefDecide's retype rule: it stops a mistake, not a bypass.
      // One read, only for a dated brief Add. Not covered, on purpose (the
      // sheet never does either): slot 0 / no slot (the card's Promise
      // button, not a brief promise) and an Add with no dueYmd (a date from
      // waitingDays alone). The sheet always sends slot 1-5 and dueYmd.
      if (slot && built.dueDate && data && data.dueYmd) {
        // Fail-open on purpose: a brief read error lets the date through
        // (an honour rule must never block a promise on a Firestore blip).
        const bs = await db.doc('leads/' + leadId + '/call_briefs/' + id).get().catch(() => null);
        const stored = bs && bs.exists ? (bs.data() || {}).brief : null;
        const bad = stored ? require('./call-brief-logic').promiseRetypeProblem(stored, data.briefPromise, String(data.dueYmd), data.retyped === true) : '';
        if (bad) throw new HttpsError('failed-precondition', bad);
      }
      const taskId = 'promise-' + id + (slot ? '-' + slot : '');
      const taskRef = db.doc('leads/' + leadId + '/tasks/' + taskId);
      const prev = await taskRef.get();
      const old = prev.exists ? (prev.data() || {}) : null;
      if (slot && old) throw new HttpsError('failed-precondition', 'That promise is already on the customer.');
      // Q11 (Jo, 2026-11-09): the why (typed, or the promise the brief pulled
      // from the call) is call content. The task reads the chip alone
      // ("Send estimate"); the full text goes in task_call_text beside it.
      const generic = PR.taskText(kind, '', built.waitingOn);
      const doc = TCT.split(Object.assign({}, built, {
        leadId, userId: lead.userId || call.userId || OWNER,
        title: built.text, createdBy: 'Promise capture', phoneCallId: id, updatedAt: FieldValue.serverTimestamp(),
      }), { title: generic, text: generic, why: '' });
      if (!doc.callText) doc.callText = false;
      if (lead.companyId || call.companyId) doc.companyId = lead.companyId || call.companyId;
      if (old && old.kind === 'promise') {
        // Editing the same promise: keep its history, never reset a miss count.
        ['missCount', 'rescheduleCount', 'madeYmd', 'madeBy', 'nudgeCount', 'waitingSince'].forEach((k) => { if (old[k] !== undefined && old[k] !== null) doc[k] = old[k]; });
        if (doc.promiseKind === 'waiting' && old.promiseKind !== 'waiting') doc.waitingSince = built.waitingSince;
        doc.done = false; doc.completedAt = null; doc.outcome = null;
      } else {
        doc.madeAt = FieldValue.serverTimestamp();
        doc.createdAt = FieldValue.serverTimestamp();
      }
      await taskRef.set(doc, { merge: true });
      // With no why the task is its own full text (callText false), so a call
      // text left from an earlier choice is never read; nothing is deleted.
      if (doc.callTextFull) await TCT.writeSide(db, 'leads/' + leadId + '/tasks/' + taskId, doc);
      if (!slot) {
        const genericRef = db.doc('leads/' + leadId + '/tasks/' + (isText ? 'sms-' : 'cube-') + id);
        const g = await genericRef.get();
        if (g.exists && (g.data() || {}).done !== true) {
          await genericRef.set({ done: true, completedAt: FieldValue.serverTimestamp(), supersededBy: taskId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        }
      }
      // A further promise (slot > 0) still marks the call handled, and the call
      // keeps pointing at its first promise when it has one.
      const keepFirst = !!(slot && call.promiseTaskId && call.promiseTaskId !== taskId);
      await ref.set(Object.assign({ handledAtMs: nowMs, handledBy: auth.uid }, keepFirst ? {} : { promiseTaskId: taskId, promiseKind: kind }), { merge: true });
      await settleAway(db, call, auth, nowMs);
      return { ok: true, on: 'task', taskId, dueDate: built.dueDate };
    }
    // J-043 (Joe, 2026-12-20): Waiting on them works on a call with no customer
    // too. It rides on the call like any other promise there: the call hides
    // until its nudge date (snoozeUntilYmd) and comes back then, or sooner when
    // they call again (a new call is its own row).
    if (slot) throw new HttpsError('failed-precondition', 'File this call on a customer first - more than one promise needs a customer.');
    const prevPromise = call.promise && call.promise.kind === 'promise' ? call.promise : null;
    const promise = Object.assign({}, built);
    if (prevPromise) ['missCount', 'rescheduleCount', 'madeYmd', 'madeBy'].forEach((k) => { if (prevPromise[k] != null) promise[k] = prevPromise[k]; });
    const patch = { promise, promiseKind: kind, followUpDate: built.dueDate, handledAtMs: null };
    if (built.dueDate > today) { patch.snoozeUntilYmd = built.dueDate; patch.snoozedBy = auth.uid; } else patch.snoozeUntilYmd = null;
    await ref.set(patch, { merge: true });
    return { ok: true, on: 'call', dueDate: built.dueDate };
  }
  // Moving a promise that rides on a call (no customer): a new date, and a
  // miss counted when it was already past due. Task promises move on the task.
  if (action === 'promiseMove') {
    const p = call.promise && call.promise.kind === 'promise' ? call.promise : null;
    if (!p) throw new HttpsError('failed-precondition', 'This call has no promise to move.');
    const today = etToday(nowMs);
    const to = String((data && data.dueYmd) || '');
    // J-043: a new time on the same day is a move too (the client sends dueBy).
    const by = data && PR.isHm(data.dueBy) ? data.dueBy : '';
    const sameDayNewTime = !!by && by !== p.dueBy && PR.dueYmdOf(p) === to;
    const bad = sameDayNewTime ? PR.dueProblem(to, today) : PR.moveProblem(p, to, today);
    if (bad) throw new HttpsError('invalid-argument', bad);
    const next = Object.assign({}, p, PR.movePatch(p, to, today), by ? { dueBy: by } : {});
    const patch = { promise: next, followUpDate: to, snoozeUntilYmd: to > today ? to : null };
    if (to > today) patch.snoozedBy = auth.uid;
    await ref.set(patch, { merge: true });
    return { ok: true, on: 'call', dueDate: to, missCount: next.missCount };
  }
  // Texts are matched to customers by the text ingest itself; only Handled applies.
  if (isText) throw new HttpsError('invalid-argument', 'Only Handled applies to texts.');
  if (action === 'attach') {
    const leadId = String((data && data.leadId) || '');
    if (!leadId || leadId.includes('/')) throw new HttpsError('invalid-argument', 'Bad lead id.');
    const ls = await db.doc('leads/' + leadId).get();
    const lead = ls.exists ? ls.data() : null;
    if (!lead || lead.deleted === true) throw new HttpsError('not-found', 'Customer not found.');
    if (!leadInCallTenant(lead, call)) throw new HttpsError('permission-denied', 'That customer is not in your company.');
    // Re-filing a filed call elsewhere: its Call Brief leaves the old customer too.
    if (call.leadId && String(call.leadId) !== leadId) await moveBriefOff({ db, id, fromId: String(call.leadId), toId: leadId });
    // J-043: an adjuster's call filed on one claim ("Which claim?" on the label
    // sheet) files THIS call only. The adjuster's number is not the customer's
    // phone and their other calls are about other claims, so nothing else moves.
    if (data && data.only === true) {
      await fileCallOnLead({ db, call, leadId, uid: auth.uid, nowMs });
      return { ok: true, leadId, phoneAdded: false, refiled: 0, only: true };
    }
    const r = await attachCallToLead({ db, call, lead, leadId, uid: auth.uid, nowMs });
    return { ok: true, leadId, phoneAdded: r.phoneAdded, refiled: r.refiled };
  }
  // "Wrong customer → move to…" from the customer page (2026-10-03): the
  // call, its timeline entry and its follow-up task leave the lead they were
  // filed on and land on the chosen one. Both leads must be in the call's
  // company. The caller's number is added to the new lead (blanks only);
  // it is never removed from the old one (it may be theirs too).
  if (action === 'move') {
    const toId = String((data && data.leadId) || '');
    if (!toId || toId.includes('/')) throw new HttpsError('invalid-argument', 'Bad lead id.');
    const fromId = call.leadId ? String(call.leadId) : '';
    if (!fromId) throw new HttpsError('failed-precondition', 'This call is not filed on a customer — attach it instead.');
    if (fromId === toId) return { ok: true, leadId: toId, moved: false };
    const [fs, ts] = await Promise.all([db.doc('leads/' + fromId).get(), db.doc('leads/' + toId).get()]);
    const from = fs.exists ? fs.data() : null;
    const to = ts.exists ? ts.data() : null;
    if (!to || to.deleted === true) throw new HttpsError('not-found', 'Customer not found.');
    if (!leadInCallTenant(to, call) || (from && !leadInCallTenant(from, call))) throw new HttpsError('permission-denied', 'That customer is not in your company.');
    const r = await moveCallToLead({ db, call, fromId, toId, to, uid: auth.uid, nowMs });
    return Object.assign({ ok: true, leadId: toId, moved: true }, r);
  }
  // (A day of texts never gets here: 'Only Handled applies to texts' above.)
  if (action === 'merge' || action === 'unmerge') {
    return mergeAction({ db, auth, call, action, data, nowMs });
  }
  if (action === 'notpersonal') {
    // The model called it personal: its CRM audio copy was deleted and no
    // notes were kept. Re-copy the recording from Jo's Drive (the original
    // never left) and put the call back in the transcription queue, marked
    // so the personal verdict can't recur.
    if (call.status !== 'personal') throw new HttpsError('failed-precondition', 'Only a call marked personal can be redone.');
    if (!call.driveFileId) throw new HttpsError('failed-precondition', 'No original recording on file.');
    const ext = String(call.fileName || '').split('.').pop().toLowerCase() || 'm4a';
    const path = L.storagePath(call.userId || OWNER, call.ymd || 'unknown', call.driveFileId, ext);
    const bytes = await (deps_.download || download)(call.driveFileId);
    await (deps_.bucket || getStorage().bucket()).file(path).save(bytes, { contentType: ext === 'm4a' ? 'audio/mp4' : 'application/octet-stream', resumable: false, metadata: { cacheControl: 'private, max-age=0' } });
    await ref.set({ status: 'stored', storagePath: path, audioRemoved: null, notPersonal: true, summary: null, callType: null, transcribeAttempts: 0, notPersonalBy: auth.uid, notPersonalAtMs: nowMs }, { merge: true });
    return { ok: true, requeued: true };
  }
  throw new HttpsError('invalid-argument', 'Unknown action.');
}

exports.callCenterAction = onCall(
  { region: 'us-central1', enforceAppCheck: true, memory: '256MiB', timeoutSeconds: 30, maxInstances: 10 },
  (request) => callAction({ db: getFirestore(), auth: request.auth, data: request.data, nowMs: Date.now() })
);

// callPromisesList — the Call Center "Said you'd do" deck's list: every open
// item the sweep email is built from (uncapped). Owner (or platform admin)
// only: the sweep is the owner's own calls.
async function promisesList({ db, auth, nowMs }) {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const role = String((auth.token || {}).role || '');
  if (!(auth.uid === OWNER || role === 'admin')) throw new HttpsError('permission-denied', 'This list is the owner\'s calls.');
  const { today, items, counts } = await gatherSweep({ db, nowMs });
  return { today, items, counts };
}

exports.callPromisesList = onCall(
  { region: 'us-central1', enforceAppCheck: true, memory: '512MiB', timeoutSeconds: 60, maxInstances: 5 },
  (request) => promisesList({ db: getFirestore(), auth: request.auth, nowMs: Date.now() })
);

// ═══════════════════════════════════════════════════════════════════════
// onCallTaskWrite (2026-10-03) — a call's follow-up task ticked ANYWHERE
// (the customer page, the Today list, "Said you'd do", a bot) → taskDone on
// the call / text day it came from. home-attention.js callNeedsYou and
// callWatch read it: a kept promise drops the person off "needs you".
// Task ids are cube-<callId> (phone_calls) and sms-<dayId> (phone_text_days).
// A DELETED follow-up task is NOT "dealt with" (2026-10-12 audit: moveCallToLead
// deletes the old task before re-pointing the call, and a lead delete removes
// its tasks; both used to mark the promise kept). Deleting changes nothing; Jo
// closes a call with Handled. Writes only when the value
// changes; the task must sit on the call's own lead.
// ═══════════════════════════════════════════════════════════════════════
const { onDocumentWritten } = require('firebase-functions/v2/firestore');

async function mirrorCallTask({ db, leadId, taskId, after }) {
  const m = /^(cube|sms|thursday)-([A-Za-z0-9_-]{5,140})$/.exec(String(taskId || ''));
  if (!m) return null;
  // thursday-<blandId> is a Thursday call's task: its call row is the
  // phone_calls/thursday_<blandId> projection (roadmap step 17C).
  const ref = db.collection(m[1] === 'sms' ? 'phone_text_days' : COLLECTION).doc(m[1] === 'thursday' ? 'thursday_' + m[2] : m[2]);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const call = snap.data() || {};
  if (call.leadId && call.leadId !== leadId) return null;
  // An UNFILED call / text day has no leadId to compare, and task ids are
  // guessable (sms-txt_<10 digits>_<yyyymmdd>): without this, any signed-in
  // user could tick a "task" on THEIR OWN lead and mark Jo's open text day
  // kept (QA 2026-10-13). The task's lead must belong to the call's tenant.
  if (!call.leadId) {
    const ls = await db.collection('leads').doc(leadId).get();
    const lead = ls && ls.exists ? (ls.data() || {}) : null;
    const sameOwner = !!(lead && call.userId && lead.userId === call.userId);
    const sameCompany = !!(lead && call.companyId && lead.companyId === call.companyId);
    if (!sameOwner && !sameCompany) return null;
  }
  if (!after) return { unchanged: true, taskDeleted: true };
  const done = after.done === true;
  if (call.taskDone === done) return { unchanged: true };
  await ref.set({ taskDone: done }, { merge: true });
  await settleAway(db, call, null, Date.now());
  return { id: m[2], done };
}

exports.onCallTaskWrite = onDocumentWritten(
  { document: 'leads/{leadId}/tasks/{taskId}', region: 'us-central1', memory: '256MiB', timeoutSeconds: 30 },
  async (event) => {
    // Most tasks are not a call's; skip them before any read.
    if (!/^(cube|sms|thursday)-/.test(String(event.params.taskId || ''))) return;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    try {
      await mirrorCallTask({ db: getFirestore(), leadId: event.params.leadId, taskId: event.params.taskId, after });
    } catch (e) {
      logger.warn('call_task_mirror_failed', { taskId: event.params.taskId, err: e && e.message });
    }
  }
);

// onLeadNumberWrite (2026-12-26) — a customer added, restored or given a new
// number picks up its own waiting calls (linkWaitingCalls). Every other lead
// write ends here before any read. Stops with the Call Center's pause.
exports.onLeadNumberWrite = onDocumentWritten(
  { document: 'leads/{leadId}', region: 'us-central1', memory: '512MiB', timeoutSeconds: 120 },
  async (event) => {
    const data = (s) => (s && s.exists ? s.data() : null);
    const after = data(event.data && event.data.after);
    const numbers = L.addedNumbers(data(event.data && event.data.before), after);
    if (!numbers.length) return;
    try {
      const db = getFirestore();
      if (await globallyPaused(db)) return;
      const r = await linkWaitingCalls({ db, leadId: event.params.leadId, lead: after, numbers, nowMs: Date.now() });
      if (r.linked || Object.keys(r.held).length) logger.info('[onLeadNumberWrite]', Object.assign({ leadId: event.params.leadId }, r));
    } catch (e) {
      logger.warn('[onLeadNumberWrite] failed', { leadId: event.params.leadId, err: e && e.message });
    }
  }
);

// callTaggedMatch — "Match my tagged contacts" (2026-10-03). Owner (or
// platform admin) only. { } previews: calls to phone contacts tagged
// "NBD Customer" that sit on no lead, each number paired with the one lead
// it matches (L.taggedContactPlan) or listed as not in the CRM yet. Nothing
// is written. { confirm: [{ key, leadId }] } files exactly the rows Jo
// confirmed — re-planned server-side, and a row whose match changed since
// the preview is skipped, never guessed at.
async function taggedMatch({ db, auth, data, nowMs }) {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const role = String((auth.token || {}).role || '');
  if (!(auth.uid === OWNER || role === 'admin')) throw new HttpsError('permission-denied', 'This is the owner\'s phone.');
  const calls = [];
  const q = await db.collection(COLLECTION).where('userId', '==', OWNER).where('leadId', '==', null).get();
  // Thursday calls' projections are filed from the Thursday inbox (roadmap step 17C).
  q.forEach((d) => { const r = Object.assign({}, d.data(), { id: d.id }); if (!TPL.isProjection(r)) calls.push(r); });
  const leads = await ownerLeads(db);
  const plan = L.taggedContactPlan({ calls, leads });
  const confirm = Array.isArray(data && data.confirm) ? data.confirm.slice(0, 500) : null;
  if (!confirm) {
    return { matches: plan.matches, notInCrm: plan.notInCrm.map((r) => ({ key: r.key, phoneDigits: r.phoneDigits, contactName: r.contactName, calls: r.callIds.length, ambiguous: r.ambiguous })) };
  }
  const byKey = new Map(plan.matches.map((m) => [m.key, m]));
  const callById = new Map(calls.map((c) => [c.id, c]));
  const leadById = new Map(leads.map((l) => [l.id, l]));
  const out = { filed: 0, calls: 0, skipped: 0 };
  for (const want of confirm) {
    const row = want && byKey.get(String(want.key || ''));
    const lead = row && leadById.get(row.leadId);
    if (!row || row.leadId !== String(want.leadId || '') || !lead) { out.skipped++; continue; }
    const first = callById.get(row.callIds[0]);
    // A number: attaching its newest call re-files the rest. No number
    // (contact-name match): each call is filed on its own.
    const r = await attachCallToLead({ db, call: first, lead, leadId: row.leadId, uid: auth.uid, nowMs });
    out.calls += 1 + r.refiled.calls;
    if (!row.phoneDigits) {
      for (const id of row.callIds.slice(1)) { await fileCallOnLead({ db, call: callById.get(id), leadId: row.leadId, uid: auth.uid, nowMs }); out.calls++; }
    }
    out.filed++;
  }
  return out;
}

exports.callTaggedMatch = onCall(
  { region: 'us-central1', enforceAppCheck: true, memory: '512MiB', timeoutSeconds: 120, maxInstances: 2 },
  (request) => taggedMatch({ db: getFirestore(), auth: request.auth, data: request.data, nowMs: Date.now() })
);

exports.claudeNotes = claudeNotes;
exports.linkWaitingCalls = linkWaitingCalls;
exports.ownerLeads = ownerLeads;
// callTranscribeNow (call-transcribe-now.js) runs one call through this pass.
exports.runTranscribe = runTranscribe;
exports.feedForCall = feedForCall;
exports.TRANSCRIBE_LEASE_MS = TRANSCRIBE_LEASE_MS;
// The morning brief's "You said you'd…" section reads the same list.
exports.gatherSweep = gatherSweep;
exports.gatherSweepWithPromises = gatherSweepWithPromises;
exports.stampDigest = stampDigest;

exports._test = {
  runIngest,
  runTranscribe,
  runSweep,
  gatherSweep,
  gatherSweepWithPromises,
  promisesList,
  callAction,
  pushUrgent,
  mirrorCallTask,
  applyLeadContact,
  taggedMatch,
  refileNumber,
  linkWaitingCalls,
  backfillSuggestions,
  reextractFacts,
  FACTS_PER_RUN, FACTS_DAY_CAP,
  readStoredAudio,
  setActionDeps(x) { deps_ = x || {}; },
  setClient(c) { _testClient = c; },
  setDeps(x) { _deps = x; },
  OWNER, COLLECTION, CONFIG,
  sendTenantAutoText, ISV_SECRETS,
  NBD_FEED, loadTenantFeeds, runTenantIngest, runTenantTranscribe, feedForCall, syncTenantTxFlags, TX_SYNC_MAX,
};
