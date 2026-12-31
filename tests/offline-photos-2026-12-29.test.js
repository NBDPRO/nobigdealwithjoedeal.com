/**
 * tests/offline-photos-2026-12-29.test.js — a photo picked with no signal is
 * never lost and never sent twice, and the person can see what still waits.
 *
 * Before this the in-app camera held every shot on the phone first; the file
 * pickers did not, or did it halfway:
 *   - the customer page's picker held a photo but did not mark it as "being
 *     sent", and sent it under a different name than the queue uses. So a queue
 *     pass during the upload, or an app closed just after it, made a second copy;
 *   - the dashboard's photo box, the photo tab and the estimate's photo step
 *     sent straight to the server and lost the photo when that failed.
 *
 * Runs the real photo-engine.js, photo-queue-recovery.js, the page's own picker
 * code and offline-sync-status.js, over one fake phone and one fake server. A
 * "page" can be thrown away and opened again: the phone's queue and the server
 * are what is left, as after a real app close.
 *
 * Zero deps. Run: node tests/offline-photos-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
async function guard(fn) {
  try { await fn(); } catch (e) { ok('section ran without throwing', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const until = async (f, ms) => { const end = Date.now() + (ms || 2000); while (Date.now() < end) { if (f()) return true; await tick(5); } return false; };

const ENGINE = read('docs/pro/js/photo-engine.js');
const RECOVERY = read('docs/pro/js/photo-queue-recovery.js');
const BOOT = read('docs/pro/js/customer-bootstrap.module.js');
const DASH = read('docs/pro/js/dashboard-bootstrap.module.js');
const shimImports = (src) => src
  .replace(/await import\(\s*'\/assets\/vendor\/firebase\/[^']+\/firebase-(\w+)\.js'\s*\)/g, "await __fb('$1')")
  .replace(/import\(\s*'\/pro\/js\/photo-exif\.js(\?v=\d+)?'\s*\)/g, '__exif()');

const PIC = (n, name, type) => {
  const b = new Blob([Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200, n)])], { type: type === undefined ? 'image/jpeg' : type });
  b.name = name || 'IMG_' + n + '.JPG';
  return b;
};
const sha = async (blob) => crypto.createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex');

/** What outlives a page: the phone's queue + localStorage, and the server. */
function world() {
  return { rows: [], nextRow: 1, ls: {}, objects: {}, docs: {}, sends: [], online: true, dead: false, refuse: null, full: false, hold: null, noStore: false };
}
/** One open page over that world. */
function page(W, o) {
  o = o || {};
  const listeners = {}, toasts = [];
  const down = () => { if (!W.online || W.dead) throw Object.assign(new Error('no connection'), { code: 'storage/retry-limit-exceeded' }); };
  const put = async (r, blob) => {
    if (W.hold) await W.hold.promise;
    if (win.__closed) return new Promise(() => {});
    down();
    if (W.refuse && W.refuse(blob)) throw Object.assign(new Error('refused'), { code: 'storage/unauthorized' });
    W.sends.push(r.path); W.objects[r.path] = blob;
  };
  const resumable = (r, blob) => ({
    snapshot: { ref: r },
    on(_e, progress, fail, done) {
      progress({ bytesTransferred: blob.size / 2, totalBytes: blob.size });
      put(r, blob).then(() => done(), (e) => fail(e));
    },
  });
  const url = async (r) => 'https://files.example/' + r.path + '?n=' + W.sends.length;
  const set = async (r, d) => { if (win.__closed) return new Promise(() => {}); down(); W.docs[r.path] = Object.assign({}, d); };
  const fb = {
    storage: { ref: (_s, p) => ({ path: p }), uploadBytes: put, uploadBytesResumable: resumable, getDownloadURL: url },
    firestore: {
      doc: (_db, c, id) => ({ path: c + '/' + id }), serverTimestamp: () => ({ __ts: true }),
      getDoc: async (r) => { down(); return { exists: () => !!W.docs[r.path], data: () => W.docs[r.path], metadata: { hasPendingWrites: !!W.unconfirmed } }; },
      collection: (_db, c) => ({ c }), where: (f, _op, v) => ({ f, v }), query: (c, ...w) => ({ c: c.c, w }),
      getDocs: async (q) => { down(); return { docs: Object.keys(W.docs).filter((k) => k.indexOf(q.c + '/') === 0 && q.w.every((x) => W.docs[k][x.f] === x.v)).map((k) => ({ id: k.slice(q.c.length + 1), data: () => W.docs[k], metadata: {} })) }; },
      setDoc: set, updateDoc: async (r, d) => { down(); if (!W.docs[r.path]) throw new Error('not-found'); Object.assign(W.docs[r.path], d); },
    },
    functions: { getFunctions: () => ({}), httpsCallable: () => async () => ({ data: {} }) },
  };
  const store = {
    MAX_ITEMS: 80,
    available: async () => true,
    add: async (it) => {
      await tick(0);
      if (W.full) throw Object.assign(new Error('full'), { reason: 'queue-full' });
      const id = W.nextRow++; W.rows.push(Object.assign({}, it, { id, capture: it.capture ? JSON.parse(JSON.stringify(it.capture)) : null })); W.ls.nbd_photo_queue_last_known_size = String(W.rows.length);
      return id;
    },
    all: async () => { await tick(0); return W.rows.map((r) => Object.assign({}, r)); },
    remove: async (id) => { if (win.__closed || o.dieBeforeRemove) return new Promise(() => {}); W.rows = W.rows.filter((r) => r.id !== id); W.ls.nbd_photo_queue_last_known_size = String(W.rows.length); return true; },
    count: async () => W.rows.length,
    pendingForUid: async (u) => W.rows.filter((r) => r.uid === u).length,
    pendingStats: async (u) => ({ count: W.rows.filter((r) => r.uid === u).length, oldestAt: Date.now() }),
    lastKnownCount: () => W.rows.length, seedLastKnown() {}, detectLoss: async () => 0, requestPersistence: async () => true,
  };
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getContext: () => ({ drawImage() {}, fillRect() {} }), toBlob: (cb) => cb(new Blob([Buffer.from([0xff, 0xd8])], { type: 'image/jpeg' })), appendChild() {}, addEventListener() {} });
  const win = {
    __fb: async (n) => fb[n], __exif: async () => ({ photoExifFields: async (_f, d) => (o.exif ? Object.assign({ deviceCapturedAt: d }, o.exif) : { capturedAt: d, capturedAtSource: 'device' }) }),
    console: { log() {}, info() {}, warn() {}, error() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, Promise, Blob, URL, JSON, Math, Date, Error, Object, Array, Set, Map, Number, String, RegExp, parseInt, isNaN, isFinite, encodeURIComponent,
    localStorage: { getItem: (k) => (k in W.ls ? W.ls[k] : null), setItem: (k, v) => { W.ls[k] = String(v); }, removeItem: (k) => { delete W.ls[k]; } },
    navigator: { get onLine() { return W.online; } },
    document: { readyState: 'complete', addEventListener() {}, getElementById: () => null, createElement: el, head: el(), querySelectorAll: () => [] },
    FileReader: function () { this.readAsDataURL = () => setTimeout(() => this.onload({ target: { result: 'data:image/jpeg;base64,/9g=' } }), 0); },
    Image: function () { const s = this; s.width = s.height = 10; Object.defineProperty(s, 'src', { set() { setTimeout(() => s.onload && s.onload(), 0); } }); },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, removeEventListener() {}, dispatchEvent: (e) => { (listeners[e.type] || []).forEach((f) => f(e)); return true; },
    crypto: o.noCrypto ? undefined : crypto.webcrypto, Uint8Array, storage: {}, db: {}, auth: { currentUser: { uid: 'u1' } }, _user: { uid: 'u1' }, _userClaims: { companyId: 'c1' },
    _customerId: 'L1', _currentLead: { id: 'L1', stage: 'inspected' }, _leads: [{ id: 'L1', stage: 'inspected' }],
    ref: fb.storage.ref, uploadBytesResumable: resumable, uploadBytes: put, getDownloadURL: url,
    collection: (_db, c) => ({ path: c }), serverTimestamp: () => ({ __ts: true }),
    addDoc: async (c, d) => { const id = 'auto' + (Object.keys(W.docs).length + 1); await set({ path: c.path + '/' + id }, d); return { id }; },
    ScriptLoader: { loadBundle: async () => { if (!win.PhotoEngine && !o.noTools) boot(); }, load: async () => {} },
    updateUploadPreviewItem() {}, updateGlobalUploadStatus() {}, _uploadQueue: [],
    showToast: (m, t) => toasts.push([String(m), t]),
    __nbdPickStallMs: 60, __nbdPhotoRetryBaseMs: 100000, __nbdMarkerSyncTimeoutMs: 20, __nbdMarkerWriteTimeoutMs: 20,
  };
  if (!W.noStore) win.NBDPhotoQueueStore = store;
  win.window = win; win.self = win; win.globalThis = win;
  vm.createContext(win);
  function boot() {
    vm.runInContext(shimImports(ENGINE), win, { filename: 'photo-engine.js' });
    if (!W.noStore) vm.runInContext(RECOVERY, win, { filename: 'photo-queue-recovery.js' });
  }
  if (!o.lazy && !o.noTools) boot();
  // The customer page's own picker functions, as the page runs them.
  const own = ['holdPickedPhoto', 'uploadSinglePhoto'].map((n) => K.sliceFn(BOOT, n)).filter(Boolean).join('\n');
  vm.runInContext(own + '\nwindow.__send = uploadSinglePhoto; window.__hold = typeof holdPickedPhoto === "function" ? holdPickedPhoto : null;', win, { filename: 'customer-bootstrap.module.js(picker)' });
  vm.runInContext('(function(){' + K.sliceFn(DASH, '_uploadPhotos') + '\nwindow.__dashUpload = _uploadPhotos; })();', win, { filename: 'dashboard-bootstrap.module.js(_uploadPhotos)' });
  return {
    win, toasts, PE: () => win.PhotoEngine, fire: (t) => (listeners[t] || []).forEach((f) => f({ type: t })),
    /** The app is killed: nothing this page still had going reaches the phone or the server. */
    close() { win.__closed = true; },
  };
}
const photoDocs = (W) => Object.keys(W.docs).filter((k) => /^photos\//.test(k)).map((k) => W.docs[k]);
const mains = (W) => Object.keys(W.objects).filter((k) => !/\/thumbs\//.test(k));
function gate() { const g = {}; g.promise = new Promise((r) => { g.open = r; }); return g; }

(async () => {
  console.log('\n1. the customer page picker: one photo, one copy');
  await guard(async () => {
    const W = world(), p = page(W);
    W.hold = gate();
    const sending = p.win.__send({ file: PIC(1), phase: 'Before' }, 0);
    await until(() => W.rows.length === 1);
    const pass = p.PE().flushUploadQueue();          // signal blips back: the queue runs while the photo is on its way
    await tick(20);
    W.hold.open(); W.hold = null;
    await Promise.all([sending, pass]); await tick(20);
    ok('a queue pass while the photo is on its way does not send it again', photoDocs(W).length === 1 && mains(W).length === 1, { docs: photoDocs(W).length, files: mains(W) });
    ok('...and the phone holds nothing after', W.rows.length === 0, W.rows.length);
  });
  await guard(async () => {
    const W = world(), p = page(W, { dieBeforeRemove: true });
    p.win.__send({ file: PIC(2), phase: 'Before' }, 0);
    await until(() => photoDocs(W).length === 1); await tick(20);
    p.close();                                       // saved on the server, app killed before the phone let go of it
    const q = page(W);
    await q.PE().flushUploadQueue(); await until(() => !W.rows.length);
    ok('an app closed just after the photo landed does not make a second copy on the next open', photoDocs(W).length === 1 && mains(W).length === 1, { docs: photoDocs(W).length, files: mains(W) });
    ok('...and the leftover is cleared from the phone', W.rows.length === 0);
  });

  await guard(async () => {
    const W = world(), p = page(W, { exif: { capturedAt: 1700000000000, capturedAtSource: 'exif', geoLocation: { lat: 40, lng: -83, accuracy: null, at: 1700000000000, source: 'exif' } } });
    p.win._focusJobId = 'j2';
    const pic = PIC(3, 'roof one.JPG');
    const saved = await p.win.__send({ file: pic, phase: 'After' }, 0);
    const d = photoDocs(W)[0] || {}, up = W.objects[d.storagePath];
    ok('the record keeps the phase, the job, and the file\'s name and size', saved.id === d.id && d.phase === 'After' && d.phaseSource === 'tag' && d.jobId === 'j2' && d.filename === 'roof one.JPG' && d.size === pic.size && d.category === 'Property', d);
    ok('...and the photo\'s own date and place', d.capturedAt === 1700000000000 && d.capturedAtSource === 'exif' && d.geoLocation.lat === 40, { at: d.capturedAt, geo: d.geoLocation });
    ok('...and its owner and company', d.userId === 'u1' && d.companyId === 'c1' && d.leadId === 'L1' && !!d.createdAt);
    ok('the original goes up byte for byte, not a smaller copy', !!up && await sha(up) === await sha(pic), up && up.size);
    const q = world(), r = page(q);
    await r.win.__send({ file: PIC(4), phase: null }, 0);
    ok('no phase picked stays no phase, and no job is made up', photoDocs(q)[0].phase === null && !('jobId' in photoDocs(q)[0]), photoDocs(q)[0]);
  });
  await guard(async () => {
    const W = world(), p = page(W);
    W.dead = true;
    const items = [5, 6, 7].map((n) => ({ file: PIC(n), phase: 'Before' }));
    for (const it of items) await p.win.__hold(it);
    ok('every picked photo is on the phone before the first one is sent', W.rows.length === 3 && !W.sends.length, W.rows.length);
    const t0 = Date.now();
    W.online = false;
    const out = await Promise.all(items.map((it, i) => p.win.__send(it, i)));
    ok('no signal: each says it is held, at once', out.every((r) => r && r.held && r.durable) && Date.now() - t0 < 500, out);
    const pickedAt = W.rows.map((r) => r.timestamp);
    p.close();
    W.dead = false; W.online = true;
    const q = page(W, { lazy: true });
    await tick(20);
    await q.win.ScriptLoader.loadBundle('photos');
    await until(() => !W.rows.length);
    const d = photoDocs(W);
    ok('app closed, opened later with signal: all three upload, once each', d.length === 3 && mains(W).length === 3 && new Set(d.map((x) => x.id)).size === 3, { docs: d.length, files: mains(W).length });
    ok('...still marked Before, with the time they were picked', d.every((x) => x.phase === 'Before' && x.phaseSource === 'tag') && d.map((x) => x.capturedAt).sort().join() === pickedAt.sort().join(), d.map((x) => [x.phase, x.capturedAt]));
    const hashes = await Promise.all(mains(W).map((k) => sha(W.objects[k])));
    const want = await Promise.all([5, 6, 7].map((n) => sha(PIC(n))));
    ok('...and still byte for byte the files that were picked', hashes.sort().join() === want.sort().join());
  });
  await guard(async () => {
    const W = world(), p = page(W, { dieBeforeRemove: true });
    p.win.__send({ file: PIC(8), phase: 'Before' }, 0);
    await until(() => photoDocs(W).length === 1); await tick(20); p.close();
    const key = Object.keys(W.docs).find((k) => /^photos\//.test(k)), first = W.docs[key].storagePath;
    Object.assign(W.docs[key], { storagePath: 'photos/u1/L1/photo_marked.jpg', url: 'marked', originalStoragePath: first, tags: ['hail'] });
    const sendsBefore = W.sends.length;
    const q = page(W); await q.PE().flushUploadQueue(); await until(() => !W.rows.length);
    ok('a photo marked up since keeps its marked picture, its tags and its untouched original', W.docs[key].url === 'marked' && W.docs[key].tags.join() === 'hail' && W.sends.length === sendsBefore, { doc: W.docs[key], sends: W.sends.length - sendsBefore });
  });
  await guard(async () => {
    const W = world(), p = page(W, { dieBeforeRemove: true });
    p.win.__send({ file: PIC(9), phase: 'Before' }, 0);
    await until(() => photoDocs(W).length === 1); await tick(20); p.close();
    W.unconfirmed = true;                            // the phone wrote the record, the server has not said yes
    const before = W.sends.length;
    const q = page(W); await q.PE().flushUploadQueue(); await until(() => !W.rows.length);
    ok('a record the server has not confirmed is not proof: the photo is sent again, onto the same record', W.sends.length > before && photoDocs(W).length === 1 && mains(W).length === 1, { sends: W.sends.length - before, docs: photoDocs(W).length });
  });

  console.log('\n1b. picking the same photo again after "not uploaded" (J-135 A15)');
  await guard(async () => {
    const W = world(), p = page(W);
    W.hold = gate();
    const first = await p.win.__send({ file: PIC(1), phase: 'Before' }, 0);
    ok('the first try stalls and is reported as not up yet', first.held === true && W.rows.length === 1, first);
    const again = await p.win.__send({ file: PIC(1), phase: 'Before' }, 0);
    ok('the same photo picked again waits as the same one', again.already === true && again.id === first.id && W.rows.length === 1, { again, rows: W.rows.length });
    W.hold.open(); W.hold = null;
    await until(() => photoDocs(W).length >= 1); await p.PE().flushUploadQueue(); await until(() => !W.rows.length); await tick(20);
    ok('the first try finishes late: one photo, one file', photoDocs(W).length === 1 && mains(W).length === 1, { docs: photoDocs(W).length, files: mains(W) });
    const third = await p.PE().uploadFiles('L1', [PIC(1), PIC(2)]);
    ok('picked once more after it landed: the saved one is used and the other photo still goes up', photoDocs(W).length === 2 && third.already === 1 && third.photos.length === 2 && third.photos[0].id === first.id, third);
    ok('...and it says so', third.text === '1 photo uploaded. 1 photo was already added or still uploading. No second copy was made.' && third.kind === 'success', third.text);
  });
  await guard(async () => {
    const W = world(), p = page(W);
    W.online = false;
    await p.win.__send({ file: PIC(1), phase: 'Before' }, 0); p.close();
    W.online = true; W.dead = true;                  // the app is opened again, still no luck
    const q = page(W);
    const r = await q.PE().uploadFiles('L1', [PIC(1)]);
    ok('picked again after the app was reopened: still one photo on the phone', W.rows.length === 1, { r, rows: W.rows.length });
    W.dead = false; await q.PE().flushUploadQueue(); await until(() => !W.rows.length);
    ok('...and one on the server', photoDocs(W).length === 1 && mains(W).length === 1, photoDocs(W).length);
  });
  await guard(async () => {
    const W = world(), p = page(W), other = page(W);  // a second page or phone: its queue is not this one's
    W.docs['photos/old'] = { id: 'old', leadId: 'L1', userId: 'u1', storagePath: 'photos/u1/L1/old.jpg', originalSha256: await sha(PIC(5)) };
    const r = await p.PE().uploadFiles('L1', [PIC(5)]);
    ok('an older photo is known by the server\'s own fingerprint', photoDocs(W).length === 1 && r.already === 1 && r.kind === 'info', r);
    W.docs['photos/else'] = { id: 'else', leadId: 'L2', userId: 'u1', storagePath: 'x', pickSha256: await sha(PIC(6)) };
    await other.PE().uploadFiles('L1', [PIC(6)]);
    ok('the same file on another customer does not count', photoDocs(W).length === 3, photoDocs(W).length);
    p.win._focusJobId = 'j2'; W.docs['photos/old'].jobId = 'j1';
    await p.win.__send({ file: PIC(5), phase: 'Before' }, 0);
    ok('...nor on this customer\'s other job', photoDocs(W).length === 4, photoDocs(W).length);
    delete W.docs['photos/old']; p.win._focusJobId = null;
    const twice = await other.PE().uploadFiles('L1', [PIC(7), PIC(7)]);
    ok('one file picked twice in one go is one photo', twice.already === 1 && photoDocs(W).filter((d) => d.pickSha256).length === 4, twice);
  });
  await guard(async () => {
    const W = world(), p = page(W, { noCrypto: true });
    await p.PE().uploadFiles('L1', [PIC(1), PIC(2)]);
    ok('a browser that cannot fingerprint still uploads every photo', photoDocs(W).length === 2, photoDocs(W).length);
  });

  console.log('\n2. every other picker: the photo box, the photo tab, the estimate, the + menu');
  await guard(async () => {
    const W = world(), p = page(W, { lazy: true });
    const r = await p.win.__dashUpload('L1', [PIC(1), PIC(2)]);
    ok('with signal: both upload, and it says so', photoDocs(W).length === 2 && r.photos.length === 2 && r.text === '2 photos uploaded.' && r.kind === 'success', r);
    W.online = false;
    const h = await p.win.__dashUpload('L1', [PIC(3), PIC(4)]);
    ok('no signal: both are kept, and it says what happens next', W.rows.length === 2 && h.held === 2 && h.text === '2 photos saved on this phone. They upload when the app is open with signal.', h.text);
    W.online = true; p.fire('online');
    await until(() => !W.rows.length);
    ok('signal back: they go up on their own, once', photoDocs(W).length === 4 && mains(W).length === 4, photoDocs(W).length);
    const none = await page(world(), { noTools: true }).win.__dashUpload('L1', [PIC(5)]);
    ok('photo tools that never loaded: it says nothing was saved', none.kind === 'error' && none.failed === 1 && /nothing was saved/.test(none.text), none);
  });
  await guard(async () => {
    const W = world(), p = page(W);
    W.hold = gate();                                 // one bar: the phone says online, nothing moves
    const t0 = Date.now();
    const r = await p.PE().uploadFiles('L1', [PIC(1), PIC(2), PIC(3), PIC(4)]);
    ok('weak signal: one photo waits, the rest are kept at once, none is lost', r.held === 4 && W.rows.length === 4 && Date.now() - t0 < 400, { held: r.held, ms: Date.now() - t0 });
    W.hold.open(); W.hold = null;
    await tick(30); await p.PE().flushUploadQueue(); await until(() => !W.rows.length);
    ok('...and each goes up once when it clears', photoDocs(W).length === 4 && mains(W).length === 4, { docs: photoDocs(W).length, files: mains(W).length });
  });
  await guard(async () => {
    const W = world(), p = page(W);
    W.refuse = (b) => b.size === 999;
    const odd = new Blob([Buffer.alloc(999, 1)], { type: 'image/jpeg' });
    const r = await p.PE().uploadFiles('L1', [PIC(1), odd, PIC(2)]);
    ok('one photo the server refuses does not stop the others, and stays on the phone', r.photos.length === 2 && r.held === 1 && W.rows.length === 1, r);
    const st = await p.win.NBDPhotoQueueRecovery.status();
    ok('...and is counted as failed', st.waiting === 1 && st.failed === 1, st);
    W.refuse = null;
    const left = await p.win.NBDPhotoQueueRecovery.retry();
    ok('Try again sends it, and the count is zero', left.waiting === 0 && left.failed === 0 && photoDocs(W).length === 3, left);
    W.rows.push({ id: 90, uid: 'u2', leadId: 'L9', blob: PIC(9), timestamp: 1 });
    ok('another person\'s photos on the same phone are not counted as mine', (await p.win.NBDPhotoQueueRecovery.status()).waiting === 0);
    W.online = false;
    await p.win.NBDPhotoQueueRecovery.retry();
    ok('Try again with no signal says the photos are safe', /No signal yet/.test(p.toasts[p.toasts.length - 1][0]), p.toasts);
  });
  await guard(async () => {
    const W = world(), p = page(W);
    W.full = true;
    const r = await p.PE().uploadFiles('L1', [PIC(1)]);
    ok('phone storage full, signal fine: the photo still uploads', r.photos.length === 1 && photoDocs(W).length === 1, r);
    W.online = false;
    const s = await p.PE().uploadFiles('L1', [PIC(2)]);
    ok('phone storage full and no signal: it says the photo was NOT saved', s.failed === 1 && s.kind === 'error' && /not saved/.test(s.text), s.text);
    const M = world(); M.noStore = true; M.online = false;
    const q = page(M), m = await q.PE().uploadFiles('L1', [PIC(3)]);
    ok('a browser with no storage: it says to keep the page open', m.held === 1 && m.memory && /Keep this page open/.test(m.text), m.text);
  });
  await guard(async () => {
    const W = world(), p = page(W);
    const big = new Blob([Buffer.alloc(15 * 1024 * 1024)], { type: 'image/jpeg' }), pdf = new Blob(['x'], { type: 'application/pdf' });
    const r = await p.PE().uploadFiles('L1', [big, pdf]);
    ok('a file the server would always refuse is turned away, not kept forever', r.failed === 2 && !W.rows.length && /too large/.test(r.text), r.text);
    const heic = PIC(6, 'IMG_6.HEIC', '');
    await p.PE().uploadFiles('L1', [heic]);
    const o = W.objects[mains(W)[0]];
    ok('an iPhone photo with no file type is sent as what it is, same bytes', o.type === 'image/heic' && await sha(o) === await sha(heic), o.type);
  });

  console.log('\n3. one notice: what is still on this phone');
  await guard(async () => {
    const H = require('./lib/nbd-os-home-harness.js');
    const SYNC = read('docs/pro/js/offline-sync-status.js');
    const open = (o) => {
      const clock = K.fakeClock(1800000000000), dom = H.makeDom(), d = dom.document, L = {}, asked = [], ls = o.ls || {};
      const create = d.createElement;
      d.createElement = (t) => { const e = create(t); e.offsetHeight = 40; return e; };
      d.documentElement.style = { p: {}, setProperty(k, v) { this.p[k] = v; }, removeProperty(k) { delete this.p[k]; } };
      d.visibilityState = 'visible';
      const nav = { onLine: o.online !== false };
      const W = { document: d, navigator: nav, Date: clock.Date, console, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, setInterval: clock.setInterval, clearInterval: clock.clearInterval,
        addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); }, localStorage: { getItem: (k) => (k in ls ? ls[k] : null) }, _user: { uid: 'u1' }, __NBD_FS_CACHE: 'memory', showToast() {},
        ScriptLoader: { loadBundle: async (n) => { asked.push(n); } }, Promise, Object, Array, Number, String, Math, Set, Map, Error, RegExp, parseInt };
      W.window = W;
      const st = { waiting: 0, failed: 0, memory: 0 };
      if (!o.bare) W.NBDPhotoQueueRecovery = { status: async () => Object.assign({}, st), retry: async () => { asked.push('retry'); if (o.fixes) Object.assign(st, { waiting: 0, failed: 0 }); } };
      vm.createContext(W); vm.runInContext(SYNC, W, { filename: 'offline-sync-status.js' });
      const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
      const el = () => { const e = d.getElementById('nbdSyncBadge'); return e && !e.hidden ? e : null; };
      return {
        st, nav, asked, el, d, W, fire: async (t) => { (L[t] || []).forEach((f) => f({ type: t })); await flush(); },
        run: async (ms) => { for (let left = ms; left > 0; left -= 250) { clock.tick(250); await flush(); } },
        words: () => (el() ? H.text(el()).replace(/\s+/g, ' ').trim() : ''), button: () => (el() ? el().querySelector('.nbd-sync-retry') : null), is: (c) => !!el() && el().classList.contains(c),
        tap: async () => { H.click(dom, el().querySelector('.nbd-sync-retry')); await flush(); },
      };
    };
    let p = open({});
    await p.run(6000);
    ok('nothing waiting: nothing is shown', !p.el());
    Object.assign(p.st, { waiting: 1 }); await p.fire('nbd:photo-queue');
    ok('a photo on its way with good signal is not announced', !p.el(), p.words());
    Object.assign(p.st, { waiting: 3 }); await p.run(6000);
    ok('still going after a few seconds: a small count', p.words() === '3 photos waiting to upload' && !p.button() && !p.is('is-photos'), p.words());
    await p.run(32000);
    ok('not moving for 30 seconds: the count and one Try again', /^3 photos are waiting on this phone\./.test(p.words()) && !!p.button() && p.is('is-photos'), p.words());
    ok('...low on the screen, so the header is not covered', !p.is('is-strip') && !p.d.documentElement.style.p['--nbd-top-chrome']);
    Object.assign(p.st, { waiting: 0 }); await p.fire('nbd:photo-queue');
    ok('it goes away at zero', !p.el(), p.words());

    p = open({ fixes: true });
    Object.assign(p.st, { waiting: 5, failed: 2 }); await p.run(2000);
    ok('failed photos are named at once', p.words() === '5 photos are waiting on this phone. 2 did not upload.Try again' || p.words() === '5 photos are waiting on this phone. 2 did not upload. Try again', p.words());
    ok('one notice, one button', p.d.querySelectorAll('#nbdSyncBadge').length === 1 && p.d.querySelectorAll('.nbd-sync-retry').length === 1);
    await p.tap();
    ok('Try again asks the queue to send, and clears when it worked', p.asked.join() === 'retry' && !p.el(), [p.asked, p.words()]);

    p = open({ online: false });
    Object.assign(p.st, { waiting: 1 }); await p.run(2000);
    ok('no signal: the strip counts it and says what happens next', p.words() === 'You\'re offline. 1 photo is waiting on this phone and will upload when you reconnect.' && p.is('is-strip') && !p.button(), p.words());
    p.W.NBDOfflineSync.settle(new Promise(() => {})); await p.fire('nbd:photo-queue');
    ok('photos and other changes share the one line', p.words() === 'You\'re offline. 1 photo and 1 change are waiting on this phone and will upload when you reconnect.', p.words());
    Object.assign(p.st, { memory: 1 }); await p.fire('nbd:photo-queue');
    ok('a photo only this page holds: it says to keep the page open', /Keep this page open\.$/.test(p.words()), p.words());

    p = open({ bare: true, ls: { nbd_photo_queue_last_known_size: '4' } });
    await p.run(6000);
    ok('a page without the photo tools loads them once when an earlier visit left photos', p.asked.join() === 'photos', p.asked);
    p = open({ bare: true, ls: { nbd_photo_queue_last_known_size: '0' } });
    await p.run(6000);
    ok('...and never when none are waiting', !p.asked.length, p.asked);
    for (const f of ['dashboard', 'customer']) {
      ok(f + '.html loads the notice and its style', /offline-sync-status\.js\?v=/.test(read('docs/pro/' + f + '.html')) && /offline-sync\.css\?v=/.test(read('docs/pro/' + f + '.html')));
    }
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
