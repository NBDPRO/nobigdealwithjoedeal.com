#!/usr/bin/env node
/*
 * job-clips-2026-12-29.test.js: walkthrough videos on a job (flag jobClips, off).
 *   the server   functions/job-clips-logic.js + job-clips-core.js run whole against a small Firestore and bucket, and
 *                the conversion runs the real ffmpeg on a made-up clip that carries a location and sound (a machine
 *                without ffmpeg skips those checks and says so)
 *   the phone    job-clip-store.js against a small IndexedDB, job-clips.js for its rules and its upload queue
 *   erasing      a clip's files sit where the photo erase paths already reach
 * Every job, person and place is made up. The rules cases are in firestore-rules.test.js and storage-rules.test.js.
 * Run: node tests/job-clips-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const { ok, section, done } = require('./lib/src-kit').suite('Walkthrough videos');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const L = require('../functions/job-clips-logic');
const C = require('../functions/job-clips-core');
const LAP = require('../functions/lead-artifact-paths');
const FF = require('../functions/reel-ffmpeg');
const { staffOfRecord } = require('../functions/portal-authz');

// ── a small Firestore and bucket ────────────────────────────────────────
const DEL = { del: true };
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
function world() {
  const docs = new Map(), files = new Map(), signed = [];
  const apply = (p, patch) => { if (!docs.has(p)) throw new Error('NOT_FOUND ' + p); const d = Object.assign({}, docs.get(p), patch); Object.keys(d).forEach((k) => { if (d[k] === DEL) delete d[k]; }); docs.set(p, d); };
  const snap = (p) => ({ exists: docs.has(p), id: p.split('/').pop(), ref: ref(p), data: () => (docs.has(p) ? Object.assign({}, docs.get(p)) : undefined) });
  const ref = (p) => ({ path: p, get: async () => snap(p), update: async (x) => apply(p, x), create: async (x) => { if (docs.has(p)) throw new Error('ALREADY_EXISTS'); docs.set(p, Object.assign({}, x)); }, delete: async () => { docs.delete(p); } });
  const query = (match) => {
    const w = []; let n = 1e9;
    const q = { where: (f, op, v) => { w.push([f, op, v]); return q; }, limit: (k) => { n = k; return q; },
      get: async () => ({ docs: [...docs.keys()].filter(match).filter((p) => w.every(([f, op, v]) => { const x = docs.get(p)[f]; return op === '==' ? x === v : typeof x === 'number' && x <= v; })).slice(0, n).map(snap) }) };
    return q;
  };
  const db = { doc: ref, collection: (c) => query((p) => p.startsWith(c + '/') && !p.slice(c.length + 1).includes('/')), collectionGroup: (g) => query((p) => p.split('/').slice(-2)[0] === g),
    runTransaction: async (fn) => { const late = []; const r = await fn({ get: (x) => x.get(), update: (x, d) => late.push([x.path, d]) }); late.forEach(([p, d]) => apply(p, d)); return r; } };
  const file = (name) => ({ name, exists: async () => [files.has(name)],
    delete: async (o) => { if (world.stuck === name) throw new Error('storage is down'); if (!files.delete(name) && !(o && o.ignoreNotFound)) throw new Error('No such object'); },
    download: async (o) => { if (!files.has(name)) throw new Error('No such object'); if (o && o.destination) fs.writeFileSync(o.destination, files.get(name).buf); return [files.get(name).buf]; },
    copy: async (to) => { files.set(to.name, Object.assign({}, files.get(name))); },
    setMetadata: async (m) => { files.get(name).token = m.metadata.firebaseStorageDownloadTokens; },
    getSignedUrl: async (o) => { signed.push(name); return ['https://storage.googleapis.com/b/' + name + '?Expires=' + o.expires + '&sig=x']; } });
  const bucket = { file, getFiles: async (o) => [[...files.keys()].filter((k) => k.startsWith(o.prefix)).map(file)],
    upload: async (from, o) => { files.set(o.destination, { buf: fs.readFileSync(from), type: o.metadata.contentType, token: (o.metadata.metadata || {}).firebaseStorageDownloadTokens }); } };
  const W = { docs, files, signed, on: true, stop: false, t: Date.UTC(2026, 11, 29, 15) };
  W.d = { db, bucket, ff: FF, FV: { serverTimestamp: () => 'now', delete: () => DEL }, HttpsError, staffOfRecord, flagFor: async (u) => W.on === true || W.on === u, killed: async () => W.stop, now: () => W.t, dayLimit: async () => { W.counted = (W.counted || 0) + 1; } };
  docs.set('leads/job1', { userId: 'rep1', companyId: 'co-a', firstName: 'Pat' });
  return W;
}
const REP = { uid: 'rep1', token: { role: 'sales_rep', companyId: 'co-a' } };
const BOSS = { uid: 'boss1', token: { role: 'manager', companyId: 'co-a' } };
const ID = 'AbCdEfGhJkLmNpQrStUv', DOC = 'leads/job1/clips/' + ID, DIR = 'photos/rep1/job1/clips/' + ID + '/';
const ASK = { leadId: 'job1', clipId: ID, contentType: 'video/quicktime', bytes: 5e6, seconds: 60 };
const no = async (p) => { try { await p; return null; } catch (e) { return e; } };
const finished = (W, more) => {
  ['original', 'play.mp4', 'silent.mp4', 'poster.jpg', 'voice.m4a'].forEach((f) => W.files.set(DIR + f, { buf: Buffer.from(f) }));
  W.docs.set(DOC, Object.assign({ leadId: 'job1', companyId: 'co-a', userId: 'rep1', status: 'ready', uploadPath: DIR + 'original', playPath: DIR + 'play.mp4', silentPath: DIR + 'silent.mp4', posterPath: DIR + 'poster.jpg', voicePath: DIR + 'voice.m4a', hasAudio: true, durationSec: 61.2, customerVisible: false, attempts: 1, deletedAtMs: null, createdAtMs: W.t }, more));
  return W;
};
const act = (W, op, more, who) => C.ACTIONS[op](W.d, who || REP, Object.assign({ leadId: 'job1', clipId: ID }, more));
const inCo = (c) => c.companyId === 'co-a';

(async () => {
  section('Before an upload');
  ok('three minutes, with a little grace for the stop button', L.startProblem(ASK) === '' && L.startProblem(Object.assign({}, ASK, { seconds: 184 })) === '' && /3 minutes/.test(L.startProblem(Object.assign({}, ASK, { seconds: 190 }))));
  ok('a size cap, video only, an id the server can trust', /300 MB/.test(L.startProblem(Object.assign({}, ASK, { bytes: 301 * 1048576 }))) && /not a video/.test(L.startProblem(Object.assign({}, ASK, { contentType: 'image/jpeg' }))) && L.startProblem(Object.assign({}, ASK, { clipId: '../../x' })) !== '' && L.startProblem(Object.assign({}, ASK, { leadId: 'a/b' })) !== '');
  let W = world();
  const slot = await act(W, 'start', ASK);
  ok('a place in the job\'s own photo folder, under the person who uploads', slot.path === DIR + 'original' && slot.status === 'uploading' && W.docs.get(DOC).customerVisible === false);
  await act(W, 'start', ASK);
  ok('asking again for the same video gives the same place and counts once', W.counted === 1 && W.docs.size === 2);
  W.files.set(DIR + 'original', { buf: Buffer.from('x') });
  ok('it arrived but the notice was lost: queued, not sent twice', (await act(W, 'start', ASK)).status === 'queued' && W.docs.get(DOC).status === 'queued');
  W = world(); W.on = false;
  ok('switch off: refused, nothing written', (await no(act(W, 'start', ASK))).code === 'failed-precondition' && W.docs.size === 1);
  W.on = true; W.stop = true;
  ok('the global stop refuses too', (await no(act(W, 'start', ASK))).code === 'failed-precondition');
  W.stop = false;
  const other = [{ uid: 'rep2', token: { role: 'sales_rep', companyId: 'co-a' } }, { uid: 'm2', token: { role: 'manager', companyId: 'co-b' } }, { uid: 'm3', token: { role: 'manager' } }];
  ok('another rep, and another company\'s manager, cannot; the company\'s own manager can', (await Promise.all(other.map((a) => no(act(W, 'start', ASK, a))))).every((e) => e && e.code === 'not-found') && (await act(W, 'start', ASK, BOSS)).path.startsWith('photos/boss1/job1/clips/'));
  W.docs.get('leads/job1').deleted = true;
  ok('a job in the Trash takes no video', (await no(act(W, 'start', ASK))).code === 'not-found');
  W = world(); for (let i = 0; i < L.MAX_PER_JOB; i++) W.docs.set('leads/job1/clips/x' + i, {});
  ok('a job holds so many videos and no more', (await no(act(W, 'start', ASK))).code === 'resource-exhausted');

  section('When it lands');
  W = world(); await act(W, 'start', ASK);
  ok('only the waiting video is queued', (await C.landed(W.d, DIR + 'original', 4e6)).queued && W.docs.get(DOC).status === 'queued' && W.docs.get(DOC).sweepAtMs === null);
  ok('the same notice twice does nothing', (await C.landed(W.d, DIR + 'original', 4e6)).ignored === true);
  finished(W);
  ok('a finished video\'s file moving to the owner\'s folder starts nothing', (await C.landed(W.d, DIR + 'original', 4e6)).ignored === true && W.docs.get(DOC).status === 'ready');
  ok('a file nobody asked for, or not the phone\'s file, starts nothing', (await C.landed(W.d, DIR.replace(ID, 'ZzZzZzZzZzZzZzZzZzZz') + 'original', 1)).ignored === true && (await C.landed(W.d, DIR + 'play.mp4', 1)).skipped === true);
  W = world(); await act(W, 'start', ASK); await C.landed(W.d, DIR + 'original', 400 * 1048576);
  ok('too big after all: failed, and no second try is offered', W.docs.get(DOC).status === 'failed' && L.canRetry(W.docs.get(DOC), W.t) === false);
  // The two function files run whole, with Firebase stood in for.
  let live = world(); const took = [];
  const reg = () => (o, h) => { h.opts = o; return h; };
  const FAKE = { 'firebase-functions/v2/https': { onCall: reg(), onRequest: reg(), HttpsError }, 'firebase-functions/v2/firestore': { onDocumentWritten: reg(), onDocumentCreated: reg() }, 'firebase-functions/v2/storage': { onObjectFinalized: reg() },
    'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } }, 'firebase-admin/firestore': { getFirestore: () => live.d.db, FieldValue: live.d.FV }, 'firebase-admin/storage': { getStorage: () => ({ bucket: () => { took.push('bucket'); return live.d.bucket; } }) } };
  const Module = require('module'), load = Module._load;
  Module._load = function (n, ...a) {
    if (FAKE[n]) return FAKE[n];
    if (n === './handlers/_shared') return { CORS_ORIGINS: [] };
    if (n === './shared') return { callableRateLimit: async () => {}, assertNotViewer: (k) => { if (k && k.role === 'viewer') throw new HttpsError('permission-denied', 'View only'); } };
    if (n === './integrations/killswitch') return { getFlags: async () => ({}) };
    return load.call(this, n, ...a);
  };
  const FN = require('../functions/job-clips'), PIPE = require('../functions/image-pipeline');
  Module._load = load;
  live.docs.set('feature_flags/_default', { jobClips: true });
  await FN.jobClip({ auth: REP, data: Object.assign({ op: 'start' }, ASK) });
  await PIPE.onPhotoUploaded({ data: { name: DIR + 'poster.jpg', contentType: 'image/jpeg', size: 9, bucket: 'b' } });
  const quiet = took.length;
  await PIPE.onPhotoUploaded({ data: { name: DIR + 'original', contentType: 'video/mp4', size: 9, bucket: 'b' } });
  ok('the photo pipeline queues the upload, and makes no photo copies of a poster', live.docs.get(DOC).status === 'queued' && took.length === quiet && !L.isClipFile('photos/rep1/job1/1_a.jpg') && !L.isClipFile('photos/rep1/clips/a.jpg'));
  ok('viewers, signed-out callers and unknown actions are refused, with App Check on', (await no(FN.jobClip({ auth: { uid: 'v', token: { role: 'viewer' } }, data: Object.assign({ op: 'start' }, ASK) }))).code === 'permission-denied' && (await no(FN.jobClip({ data: {} }))).code === 'unauthenticated' && (await no(FN.jobClip({ auth: REP, data: { op: 'constructor' } }))).code === 'invalid-argument' && FN.jobClip.opts.enforceAppCheck === true);
  live.docs.set('feature_flags/_default', { jobClips: 'yes' });
  ok('only the word true switches it on', (await no(FN.jobClip({ auth: REP, data: Object.assign({ op: 'start' }, ASK) }))).code === 'failed-precondition');
  const wo = FN.jobClipWorker.opts, was = took.length;
  await FN.jobClipWorker({ data: { after: { exists: true, data: () => ({ status: 'ready' }) } }, params: {} });
  ok('one video at a time, nine minutes, never retried by the platform, few machines; other changes to a clip do nothing', wo.concurrency === 1 && wo.maxInstances === 2 && wo.retry === false && wo.timeoutSeconds === 540 && took.length === was);

  section('The copies');
  W = world(); await act(W, 'start', ASK);
  W.files.set(DIR + 'original', { buf: Buffer.from('not a video at all'), token: 'public-link' }); W.docs.get(DOC).status = 'queued';
  if (!FF.ffmpegPath()) console.log('  (no ffmpeg on this machine: the real conversion is not checked here)');
  else {
    const bad = await C.convert(W.d, 'job1', ID);
    ok('a broken file: failed, in plain words, once', bad.error && W.docs.get(DOC).status === 'failed' && !/ffmpeg|Invalid data/i.test(W.docs.get(DOC).error) && W.docs.get(DOC).attempts === 1);
    ok('a failure never runs again by itself', (await C.convert(W.d, 'job1', ID)).skipped === true && W.docs.get(DOC).attempts === 1);
    for (let i = 0; i < 5; i++) { await no(act(W, 'retry')); await C.convert(W.d, 'job1', ID); }
    ok('Try again stops at three conversions', W.docs.get(DOC).attempts === 3 && (await no(act(W, 'retry'))).code === 'failed-precondition');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-')), movie = path.join(tmp, 'in.mov');
    execFileSync(FF.ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=440:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-metadata', 'location=+39.1234-084.5678/', '-metadata', 'com.apple.quicktime.location.ISO6709=+39.1234-084.5678/', '-metadata', 'com.apple.quicktime.model=Phone', '-movflags', 'use_metadata_tags', movie]);
    const say = (p) => { const f = path.join(tmp, 'look'); fs.writeFileSync(f, W.files.get(p).buf); return require('child_process').spawnSync(FF.ffmpegPath(), ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr; };
    W = world(); await act(W, 'start', ASK);
    W.files.set(DIR + 'original', { buf: fs.readFileSync(movie), token: 'public-link' });
    ok('control: the phone\'s file names a place', L.namesAPlace(say(DIR + 'original')) && W.files.get(DIR + 'original').buf.includes('39.1234'));
    await C.landed(W.d, DIR + 'original', 1);
    const got = await C.convert(W.d, 'job1', ID), c = W.docs.get(DOC);
    ok('converted', got.ok === true && c.status === 'ready' && Math.abs(c.durationSec - 4) < 0.3 && c.width === 720 && c.height === 1280, JSON.stringify([got, c]));
    ok('no copy names a place or the phone', ['play.mp4', 'silent.mp4', 'poster.jpg', 'voice.m4a'].every((f) => !L.namesAPlace(say(DIR + f)) && !W.files.get(DIR + f).buf.includes('39.1234') && !/quicktime\.model/.test(say(DIR + f))));
    ok('the office copy has sound, the silent one has no sound track at all', /Audio:/.test(say(DIR + 'play.mp4')) && /Video:/.test(say(DIR + 'silent.mp4')) && !/Audio:/.test(say(DIR + 'silent.mp4')));
    ok('no file can be opened by a permanent link, the phone\'s own included', [...W.files.values()].every((f) => !f.token));
    ok('nobody was shown anything', c.customerVisible === false && !c.customer && W.docs.get('leads/job1').clipsShared === undefined);
    ok('the sound for the note is small enough for the transcription', W.files.get(DIR + 'voice.m4a').buf.length * 45 < L.MAX_VOICE_BYTES);
    W = world(); await act(W, 'start', ASK); W.files.set(DIR + 'original', { buf: fs.readFileSync(movie) }); W.docs.get(DOC).status = 'queued';
    const real = W.d.ff.run; W.d.ff = Object.assign({}, FF, { run: async (a, o) => { if (a.includes('silent.mp4') && a.includes('copy')) { W.docs.delete(DOC); } return real(a, o); } });
    await C.convert(W.d, 'job1', ID);
    ok('removed for good while it converted: no copy is left behind', ![...W.files.keys()].some((k) => /play|silent|poster|voice/.test(k)));
    W = world(); await act(W, 'start', ASK); W.files.set(DIR + 'original', { buf: fs.readFileSync(movie) }); W.docs.get(DOC).status = 'queued'; W.on = false;
    ok('switched off before its turn: not converted', (await C.convert(W.d, 'job1', ID)).refused === 'off' && W.files.size === 1);
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  section('What the customer sees');
  const URLS = (id) => ({ video: '/portal-file/T/clip/' + id + '/v', poster: '/portal-file/T/clip/' + id + '/p' });
  W = finished(world());
  ok('nothing until a person marks it', (await C.forCustomer(W.d, 'job1', W.docs.get('leads/job1'), inCo, URLS)).length === 0 && W.signed.length === 0);
  await act(W, 'share', { on: true });
  let seen = await C.forCustomer(W.d, 'job1', W.docs.get('leads/job1'), inCo, URLS);
  const cust = W.docs.get(DOC).customer;
  ok('marked: a fresh copy of the silent file, at an address of ours that dies with the link', seen.length === 1 && W.files.get(cust.videoPath).buf.toString() === 'silent.mp4' && seen[0].url === '/portal-file/T/clip/' + ID + '/v' && seen[0].posterUrl.endsWith('/p'));
  ok('and nothing else: no job, person, path or sound', Object.keys(seen[0]).sort().join() === 'atMs,id,posterUrl,seconds,url' && W.signed.length === 0 && Object.keys(cust).sort().join() === 'posterPath,videoPath');
  const open1 = (f, id) => C.customerClip(W.d, 'job1', W.docs.get('leads/job1'), id || ID, f || inCo);
  const f1 = await open1();
  ok('the address opens the customer\'s own copy and picture, never the office\'s', f1.video === cust.videoPath && f1.poster === cust.posterPath);
  ok('and not for another company, a made-up id, or a job that shows none', !(await open1(() => false)) && !(await open1(null, 'ZZZZZZZZZZZZZZZZZZZZ')) && !(await open1(null, '../x')) && !(await C.customerClip(W.d, 'job1', { userId: 'rep1' }, ID, inCo)));
  W.stop = true; const s1 = await open1(); W.stop = false; W.on = false; const s2 = await open1(); W.on = true;
  ok('the global stop and the switch close it too', !s1 && !s2 && !!(await open1()));
  W.docs.get(DOC).customer = Object.assign({}, cust, { videoPath: 'documents/rep9/other/contract.html' });
  ok('a record aimed at another file is neither listed nor opened', !(await open1()) && (await C.forCustomer(W.d, 'job1', W.docs.get('leads/job1'), inCo, URLS)).length === 0);
  W.docs.get(DOC).customer = cust;
  ok('another company\'s row never shows', (await C.forCustomer(W.d, 'job1', W.docs.get('leads/job1'), () => false, URLS)).length === 0);
  W.stop = true; ok('the global stop hides it at once', (await C.forCustomer(W.d, 'job1', W.docs.get('leads/job1'), inCo, URLS)).length === 0); W.stop = false;
  W.on = false; ok('so does the switch', (await C.forCustomer(W.d, 'job1', W.docs.get('leads/job1'), inCo, URLS)).length === 0); W.on = true;
  await act(W, 'share', { on: true });
  ok('marking twice makes no second copy', [...W.files.keys()].filter((k) => /customer-/.test(k)).length === 2);
  world.stuck = cust.videoPath;
  ok('if the copy cannot be deleted it still says it is showing', !!(await no(act(W, 'share', { on: false }))) && W.docs.get(DOC).customerVisible === true);
  world.stuck = null;
  await act(W, 'share', { on: false });
  ok('turned off: the address opens nothing, the files are gone so old links are dead, and the job no longer says it has one', ![...W.files.keys()].some((k) => /customer-/.test(k)) && W.docs.get(DOC).customer === null && !('clipsShared' in W.docs.get('leads/job1')) && !(await open1()));
  ok('a video that is not ready, or deleted, cannot be shown', (await no(act(finished(world(), { status: 'processing' }), 'share', { on: true }))).code === 'failed-precondition' && (await no(act(finished(world(), { deletedAtMs: 5 }), 'share', { on: true }))).code === 'failed-precondition');
  const portal = read('functions/portal.js');
  ok('the portal reads clips only when the job has one, through the same company check as the photos', /if \(lead\.clipsShared === true\) \{/.test(portal) && /\(c\) => recordInPortalTenant\(c, \['userId'\], tenant\)/.test(portal));
  const pj = read('docs/pro/js/portal.js'), pvm = vm.createContext({ esc: (s) => String(s).replace(/[&<>"']/g, (x) => '&#' + x.charCodeAt(0) + ';'), Date });
  vm.runInContext(pj.slice(pj.indexOf('  function _clipsHtml('), pj.indexOf('  function _dropGoneClips(')) + ';this.f=_clipsHtml', pvm);
  const h = pvm.f([{ id: 'a"b', url: '/portal-file/T0K/clip/a/v', posterUrl: '/portal-file/T0K/clip/a/p', atMs: null }, { id: 'c', url: 'javascript:alert(1)' }, { id: 'd', url: 'https://elsewhere.example/v.mp4' }]);
  ok('the page says there is no sound, escapes, and takes our own addresses only', /1 video from your project/.test(h) && / poster="\/portal-file\/T0K\/clip\/a\/p"/.test(h) && !/elsewhere/.test(h) && /This video has no sound\./.test(h) && !/javascript/.test(h) && !/a"b/.test(h) && pvm.f([]) === '' && pvm.f(undefined) === '');

  section('Links for the office, the note, the Trash');
  W = finished(world());
  const l = await act(W, 'link', {}, BOSS);
  ok('an hour\'s link to the copy with sound', l.url.includes('play.mp4') && l.url.includes('Expires=' + (W.t + L.OFFICE_LINK_MS)));
  W.docs.get(DOC).playPath = 'documents/rep9/other/contract.html';
  ok('a path outside the clip\'s folder is never signed', (await no(act(W, 'link'))).code === 'failed-precondition' && !W.signed.includes('documents/rep9/other/contract.html'));
  W = finished(world());
  ok('the sound goes back to the phone, and saves nothing', Buffer.from((await act(W, 'voice')).audioBase64, 'base64').toString() === 'voice.m4a' && W.docs.size === 2);
  await act(W, 'share', { on: true }); await act(W, 'trash');
  ok('deleted: hidden from the customer at once, kept 30 days', ![...W.files.keys()].some((k) => /customer-/.test(k)) && W.docs.get(DOC).sweepAtMs === W.t + 30 * L.DAY && W.files.has(DIR + 'original'));
  await act(W, 'restore');
  ok('put back, and not shown to the customer again by itself', W.docs.get(DOC).deletedAtMs === null && W.docs.get(DOC).customerVisible === false && W.docs.get(DOC).sweepAtMs === null);
  ok('removing for good needs the Trash first', (await no(act(W, 'remove'))).code === 'failed-precondition' && W.files.size === 5);
  await act(W, 'trash'); W.t += 29 * L.DAY; await C.sweep(W.d);
  ok('day 29: still there', W.docs.has(DOC));
  W.t += 2 * L.DAY; world.stuck = DIR + 'play.mp4'; await C.sweep(W.d);
  ok('a file that will not delete keeps its record', W.docs.has(DOC)); world.stuck = null;
  await C.sweep(W.d);
  ok('day 31: the record and every file are gone', !W.docs.has(DOC) && W.files.size === 0);
  W = world(); await act(W, 'start', ASK); W.t += 8 * L.DAY; await C.sweep(W.d);
  ok('an upload nobody finished is cleared after a week', !W.docs.has(DOC));

  section('Erasing a customer');
  const every = ['original', 'play.mp4', 'silent.mp4', 'poster.jpg', 'voice.m4a', 'customer-1.mp4', 'customer-1.jpg'].map((f) => DIR + f);
  ok('a customer removed for good takes the clip and every copy (the row names them, the folder is the job\'s)', every.every((p) => LAP.isReapableLeadArtifactPath(p, 'job1')) && every.every((p) => !LAP.isReapableLeadArtifactPath(p, 'job2')));
  ok('the job\'s photo folder is swept by name, so a copy no row names goes too', LAP.LEAD_ARTIFACT_PREFIXES.includes('photos') && every.every((p) => p.startsWith('photos/rep1/job1/')));
  W = finished(world()); await act(W, 'share', { on: true });
  ok('the row leads the sweep to its files, the customer\'s copy included', (() => { const refs = LAP.storageRefsIn(W.docs.get(DOC)); return ['original', 'play.mp4', 'silent.mp4', 'voice.m4a', 'poster.jpg'].every((f) => refs.includes(DIR + f)) && refs.includes(W.docs.get(DOC).customer.videoPath); })());
  const UO = require('../functions/integrations/user-owned');
  ok('closing an account erases them, and a removed member\'s move carries them', UO.ERASURE_STORAGE_PREFIXES.includes('photos') && UO.STORAGE_PREFIXES.includes('photos') && UO.FLAT_USER_COLLECTIONS.some((c) => c.name === 'leads' && c.recursive === true));
  ok('joining two customers brings the videos and what the customer may see', require('../functions/customer-merge-logic').SUB_COLLECTIONS.includes('clips') && require('../functions/customer-merge-logic').FILL_FIELDS.includes('clipsShared'));
  const idx = JSON.parse(read('firestore.indexes.json'));
  ok('the daily clean-up has its index', idx.fieldOverrides.some((f) => f.collectionGroup === 'clips' && f.fieldPath === 'sweepAtMs' && f.indexes.some((i) => i.queryScope === 'COLLECTION_GROUP')));

  section('On the phone: the rules');
  const J = require('../docs/pro/js/job-clips.js');
  ok('the same limits as the server', J.MAX_SECONDS === L.MAX_SECONDS && J.GRACE === L.GRACE_SECONDS && J.MAX_BYTES === L.MAX_BYTES && J.FLAG === L.FLAG);
  const F = (o) => Object.assign({ size: 5e6, type: 'video/mp4', name: 'a.mp4' }, o);
  ok('checked before it goes up', J.problem(F(), 100) === '' && /3:10 long/.test(J.problem(F(), 190)) && /400 MB/.test(J.problem(F({ size: 400 * 1048576 }), 60)) && /not a video/.test(J.problem(F({ type: 'application/pdf', name: 'a.pdf' }), null)) && /empty/.test(J.problem(F({ size: 0 }), 5)));
  ok('a length this browser cannot read is left to the server; an empty type is read off the name', J.problem(F(), null) === '' && J.typeOf({ type: '', name: 'IMG_1.MOV' }) === 'video/quicktime');
  ok('kept: says it starts over, not that it goes on', /from the start next time/.test(J.upText({ state: 'up', pct: 40, kept: true })));
  ok('not kept: says closing loses it', /closing the app loses it/.test(J.upText({ state: 'up', pct: 40, kept: false })) && /closing the app loses it/.test(J.upText({ state: 'offline', pct: 40, kept: false })));
  ok('a lost signal waits; a refusal does not go round and round', J.passes('storage/retry-limit-exceeded') && J.passes('functions/unavailable') && J.passes(undefined) && !J.passes('storage/unauthorized') && !J.passes('functions/failed-precondition') && !J.passes('functions/resource-exhausted') && J.waitMs(1) === 5000 && J.waitMs(50) === 300000);
  const src = read('docs/pro/js/job-clips.js');
  ok('the transcription gets no job id, so it saves nothing by itself', /call\('transcribeVoiceMemo', \{ audioBase64: a\.audioBase64, mimeType: a\.mimeType \}\)/.test(src));
  ok('no permanent link is made, and the clip record is not written from here', !/getDownloadURL|updateDoc|setDoc/.test(src));
  ok('the Photos tab asks for the card only when the code is there', /if \(window\.NBDJobClips\) html \+= window\.NBDJobClips\.card\(_leadId\);/.test(read('docs/pro/js/customer-photo-hub.js')));

  section('On the phone: keeping a video');
  function idb(limit) {
    const S = { clips: new Map(), pieces: new Map() }, key = (k) => (Array.isArray(k) ? k[0] + '|' + k[1] : k);
    const size = () => [...S.pieces.values()].reduce((n, b) => n + b.byteLength, 0);
    const req = (result) => ({ result });
    const db = { createObjectStore() {}, close() {}, transaction(_n, mode) {
      const undo = [new Map(S.clips), new Map(S.pieces)], t = { error: null, objectStore: (n) => ({ put: (v, k) => { S[n].set(key(k || v.id), v); return req(); }, get: (k) => req(S[n].get(key(k))), getAll: () => req([...S[n].values()]), delete: (k) => { if (k && k.pre) [...S[n].keys()].filter((x) => x.startsWith(k.pre + '|')).forEach((x) => S[n].delete(x)); else S[n].delete(key(k)); return req(); } }) };
      setImmediate(() => { if (mode === 'readwrite' && size() > limit) { [S.clips, S.pieces] = undo; t.error = new Error('QuotaExceededError'); t.onabort(); } else t.oncomplete(); });
      return t;
    } };
    return { S, indexedDB: { open: () => { const r = { result: db }; setImmediate(() => r.onsuccess()); return r; } }, IDBKeyRange: { bound: (a) => ({ pre: a[0] }) } };
  }
  const store = (limit, estimate) => { const k = idb(limit); const w = { indexedDB: k.indexedDB, IDBKeyRange: k.IDBKeyRange, navigator: { storage: estimate ? { estimate: async () => estimate } : undefined } }; vm.runInNewContext(read('docs/pro/js/job-clip-store.js'), { window: w, Blob, console: { warn() {} }, Promise, Object, Error, Infinity }); return { s: w.NBDClipStore, S: k.S }; };
  const nine = Buffer.alloc(9 * 1048576); for (let i = 0; i < nine.length; i += 997) nine[i] = i % 251;
  const row = (id, uid) => ({ id, uid: uid || 'rep1', leadId: 'job1', type: 'video/mp4', seconds: 9, takenAtMs: 1 });
  let K = store(1e9);
  ok('kept in pieces and read back byte for byte', (await K.s.put(row('v1'), new Blob([nine]))) === true && K.S.pieces.size === 3 && Buffer.from(await (await K.s.read('v1')).arrayBuffer()).equals(nine));
  ok('only the person who recorded it gets it back', (await K.s.list('rep2')).length === 0 && (await K.s.list('')).length === 0 && (await K.s.list('rep1')).length === 1);
  K.S.pieces.delete('v1|1');
  ok('a piece missing: null, never half a video', (await K.s.read('v1')) === null);
  await K.s.remove('v1'); ok('removed with its pieces', K.S.clips.size === 0 && K.S.pieces.size === 0);
  K = store(6 * 1048576);
  ok('the phone fills up half way: says not kept, and leaves nothing', (await K.s.put(row('v2'), new Blob([nine]))) === false && K.S.clips.size === 0 && K.S.pieces.size === 0);
  K = store(1e9, { quota: 10 * 1048576, usage: 2 * 1048576 });
  ok('too little room by the browser\'s own count: not started', (await K.s.put(row('v3'), new Blob([nine]))) === false && K.S.pieces.size === 0);
  ok('no storage at all: false, not an error', await (async () => { const w = {}; vm.runInNewContext(read('docs/pro/js/job-clip-store.js'), { window: w, Blob, console: { warn() {} }, Promise, Object, Error, Infinity }); return (await w.NBDClipStore.put(row('v4'), new Blob([nine]))) === false && (await w.NBDClipStore.list('rep1')).length === 0; })());

  section('On the phone: sending it');
  function phone(o) {
    const on = {}, calls = [], w = { timers: 0 };
    const el = () => ({ setAttribute() {}, addEventListener() {}, appendChild() {}, remove() {}, click() {}, style: {}, classList: { add() {}, remove() {} }, removeAttribute() {}, set src(_v) { setImmediate(() => this.onloadedmetadata && (this.duration = o.seconds || 30, this.onloadedmetadata())); } });
    Object.assign(w, { document: { createElement: el, querySelectorAll: () => [], querySelector: () => null, getElementById: () => null, addEventListener() {}, body: el() }, addEventListener: (n, f) => { (on[n] = on[n] || []).push(f); }, removeEventListener: (n, f) => { on[n] = (on[n] || []).filter((x) => x !== f); },
      navigator: { onLine: true }, crypto: require('crypto').webcrypto, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, NBDFlags: { enabled: (n) => n === 'jobClips' && o.flag !== false }, _user: { uid: 'rep1' }, storage: {}, db: {}, collection: () => 'c', getDocs: async () => ({ forEach() {} }), showToast: (m) => calls.push('toast ' + m),
      _functions: {}, _httpsCallable: (_f, name) => async (d) => { calls.push(name + ' ' + d.op); if (o.start) { const e = o.start(); if (e) throw e; } return { data: { path: 'p/' + d.clipId, status: o.status || 'uploading' } }; }, NBDClipStore: o.store });
    w.window = w;
    w.__tasks = [];
    const sdk = { ref: (_s, p) => p, uploadBytesResumable: (p) => { const t = { p, log: [], pause() { t.log.push('pause'); return true; }, resume() { t.log.push('resume'); return true; }, on(_e, prog, err, end) { t.prog = prog; t.err = err; t.end = end; } }; w.__tasks.push(t); return t; } };
    vm.runInNewContext(read('docs/pro/js/job-clips.js').replace("import('/assets/vendor/firebase/10.12.2/firebase-storage.js')", '__sdk()'), Object.assign({ __sdk: async () => sdk, setTimeout: (f, n) => { const t = setTimeout(f, n); if (t.unref) t.unref(); return t; }, clearTimeout, setInterval: () => 0, clearInterval() {}, Promise, console, Uint8Array, Array, Object, Date, Math, Number, String, Error, isFinite, JSON }, { window: w }));
    return { w, on, calls, J: w.NBDJobClips, jobs: () => Object.values(w.NBDJobClips._s.jobs), tick: () => new Promise((r) => setTimeout(r, 25)) };
  }
  const kept = () => { const m = new Map(); return { m, put: async (r, b) => { m.set(r.id, [r, b]); return true; }, read: async (id) => (m.get(id) || [])[1] || null, remove: async (id) => m.delete(id), list: async () => [...m.values()].map((x) => Object.assign({ bytes: x[1].size }, x[0])) }; };
  const clip = Object.assign(new Blob([Buffer.alloc(1000)], { type: 'video/mp4' }), { name: 'a.mp4', lastModified: 5 });
  let S = kept(), P = phone({ store: S });
  await P.J.add('job1', clip); await P.tick();
  ok('kept on the phone before the first byte goes up', S.m.size === 1 && P.w.__tasks.length === 1 && P.jobs()[0].kept === true && !(P.on.beforeunload || []).length);
  P.w.__tasks[0].prog({ bytesTransferred: 400, totalBytes: 1000 });
  P.on.offline.forEach((f) => f()); ok('no signal: paused at its place', P.w.__tasks[0].log.join() === 'pause' && P.jobs()[0].state === 'offline' && P.jobs()[0].pct === 40);
  P.on.online.forEach((f) => f()); ok('signal back: the same upload goes on', P.w.__tasks[0].log.join() === 'pause,resume' && P.w.__tasks.length === 1);
  P.w.__tasks[0].end(); await P.tick();
  ok('arrived: only then is the phone\'s copy let go', S.m.size === 0 && P.jobs().length === 0);
  S = kept(); P = phone({ store: S }); await P.J.add('job1', clip); await P.tick();
  P = phone({ store: S }); await P.tick(); await P.tick();
  ok('the app was closed: the next open sends it again', P.w.__tasks.length === 1 && P.jobs().length === 1);
  P = phone({ store: S, status: 'ready' }); await P.tick(); await P.tick();
  ok('it had already arrived: nothing is sent twice', P.w.__tasks.length === 0 && S.m.size === 0);
  P = phone({ store: { put: async () => false, read: async () => null, remove: async () => true, list: async () => [] } }); await P.J.add('job1', clip); await P.tick();
  ok('not kept: the browser asks before leaving, and it still goes up', P.on.beforeunload.length === 1 && P.jobs()[0].kept === false && P.w.__tasks.length === 1);
  P.w.__tasks[0].err({ code: 'storage/unauthorized' }); await P.tick();
  ok('refused: stops, keeps the video on screen, sends no more', P.jobs()[0].failed.startsWith('The upload was refused.') && P.w.__tasks.length === 1);
  P = phone({ store: kept(), start: () => Object.assign(new Error('no'), { code: 'functions/unavailable' }) }); await P.J.add('job1', clip); await P.tick();
  ok('the server is not reachable: waits and will try again', P.jobs()[0].state === 'waiting' && P.jobs()[0].nextAt > Date.now() && !P.jobs()[0].failed);
  P = phone({ store: kept(), seconds: 400 }); await P.J.add('job1', clip); await P.tick();
  ok('too long: never sent, still there to save to the phone', P.w.__tasks.length === 0 && P.jobs()[0].failed.startsWith('That video is 6:40 long'));
  P = phone({ store: S = kept(), flag: false }); S.m.set('x', [row('x'), clip]); await P.tick();
  ok('switch off: no card, nothing sent', P.J.card('job1') === '' && P.w.__tasks.length === 0);
  done();
})().catch((e) => { console.error(e); process.exit(1); });
