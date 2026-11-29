#!/usr/bin/env node
/**
 * Daily Success progress photos: the first photo of each pose is never pruned, and "Save all photos" (2026-11-29).
 *
 * The photos have exactly one copy, in one browser's IndexedDB, capped at 60. The cap deleted the oldest first, so the
 * "before" picture was the first to go, without a word. And nothing could get a photo out of the browser.
 *
 *   A  prune: the oldest go first, except the first photo of each pose (per account)
 *   B  the file names a saved photo gets
 *   C  the .zip built on the device (stored, no library): read back here entry by entry
 *   D  the real measurements-ui.js in a vm: the panel, the zip it hands the browser, share batches, the cap
 *
 * Run: node tests/ds-photos-save-all-2026-11-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const PH = require(path.join(DS, 'js', 'photos-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ok  ' + label); passed++; }
  else { console.log('  FAIL ' + label + (detail ? ' - ' + detail : '')); failed++; }
}
const settle = (ms) => new Promise((r) => setTimeout(r, ms || 30));
/** Wait until something is true. The suite runs on a busy machine: it polls for the thing it waits on, never a fixed sleep. */
const until = async (fn, ms) => { const end = Date.now() + (ms || 8000); while (Date.now() < end) { let v = false; try { v = fn(); } catch (_) { v = false; } if (v) return true; await settle(10); } return false; };
/** The Save all photos panel has finished preparing (a row to download, or a line saying why not). */
const ready = (h) => until(() => /zip-dl|No photos to save yet|not available/.test(h.els.phSave.innerHTML));
const mk = (id, date, pose, owner) => ({ id, date, pose, owner: owner || null, blob: {} });
const day = (n) => { const d = new Date(2026, 0, 1 + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
/** What the phone does on every add: store it, then delete whatever prune names. */
function addAll(photos, max) {
  let kept = [];
  for (const p of photos) { kept.push(p); const drop = new Set(PH.prune(kept, max)); kept = kept.filter((x) => !drop.has(x.id)); }
  return kept;
}
/** The rule before 2026-11-29, kept here as the control: the oldest go first, whatever they are. */
const oldPrune = (list, max) => { const s = list.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)); return s.length > max ? s.slice(0, s.length - max).map((p) => p.id) : []; };

console.log('A. the cap never removes the first photo of a pose');
{
  const front = Array.from({ length: 65 }, (_, i) => mk('f' + String(i).padStart(3, '0'), day(i), 'front'));
  const drop = PH.prune(front);
  ok('65 photos: 5 go', drop.length === 5);
  ok('the first one is not among them (the "before" picture stays)', !drop.includes('f000'), drop.join());
  ok('the next oldest go instead', drop.join() === 'f001,f002,f003,f004,f005');
  ok('control: the old rule deleted the first photo first', oldPrune(front, 60)[0] === 'f000');
  ok('at or under the cap nothing goes', PH.prune(front.slice(0, 60)).length === 0 && PH.prune(front.slice(0, 3)).length === 0 && PH.prune([]).length === 0 && PH.prune(null).length === 0);

  // A year of weekly photos in three poses, added one at a time.
  const year = [];
  for (let w = 0; w < 52; w++) ['front', 'side', 'back'].forEach((pose) => year.push(mk(pose[0] + String(w).padStart(2, '0'), day(w * 7), pose)));
  const kept = addAll(year, 60);
  const ids = new Set(kept.map((p) => p.id));
  ok('after 156 photos the phone holds exactly 60', kept.length === 60);
  ok('...and still has the very first front, side and back', ids.has('f00') && ids.has('s00') && ids.has('b00'), [...ids].slice(0, 6).join());
  ok('...plus the newest ones', ids.has('f51') && ids.has('s51') && ids.has('b51') && ids.has('f33'));
  ok('...and "Then and now" still pairs the first with the latest', ['front', 'side', 'back'].every((pose) => { const pair = PH.firstAndLatest(kept, pose); return pair && pair.first.date === day(0) && pair.latest.date === day(51 * 7); }));
  ok('control: under the old rule the first of every pose was gone', (() => {
    let k = [];
    for (const p of year) { k.push(p); const d = new Set(oldPrune(k, 60)); k = k.filter((x) => !d.has(x.id)); }
    return !k.some((p) => p.id === 'f00' || p.id === 's00' || p.id === 'b00');
  })());

  ok('firstIds: one per pose, the oldest of each', [...PH.firstIds([mk('b', day(5), 'front'), mk('a', day(2), 'front'), mk('c', day(9), 'side'), mk('d', day(1), 'side')])].sort().join() === 'a,d');
  ok('two photos of a pose on the same first day: one of them is the first (by id), the other can go', [...PH.firstIds([mk('z', day(0), 'front'), mk('a', day(0), 'front')])].join() === 'a');
  const two = [mk('a1', day(0), 'front', 'A'), mk('b1', day(1), 'front', 'B')].concat(Array.from({ length: 70 }, (_, i) => mk('a' + (100 + i), day(10 + i), 'front', 'A')));
  ok('each account keeps its own first photo', !PH.prune(two).includes('a1') && !PH.prune(two).includes('b1') && PH.prune(two).length === 12);
  const three = [mk('f', day(0), 'front'), mk('s', day(1), 'side'), mk('b', day(2), 'back'), mk('x', day(3), 'front')];
  ok('a cap smaller than the number of first photos never deletes one of them', PH.prune(three, 2).join() === 'x');
  ok('junk in the list does not throw', PH.prune([null, undefined].concat(front)).length === 5);
  ok('the cap is still 60', PH.MAX_PHOTOS === 60);
}

console.log('B. file names');
{
  const list = [mk('ph_2', '2026-10-22', 'front'), mk('ph_1', '2026-09-01', 'side'), mk('ph_3', '2026-10-22', 'front'), mk('ph_4', '2026-10-22', 'front'), { id: 'x', date: 'soon', pose: 'selfie', blob: {} }, { id: 'nob', date: '2026-10-01', pose: 'back' }];
  const out = PH.exportList(list);
  ok('oldest first, named by day and pose', out.map((x) => x.name).join() === 'progress-2026-09-01-side.jpg,progress-2026-10-22-front.jpg,progress-2026-10-22-front-2.jpg,progress-2026-10-22-front-3.jpg,progress-undated-photo.jpg', out.map((x) => x.name).join());
  ok('a row with no picture is left out', out.length === 5 && !out.some((x) => x.photo.id === 'nob'));
  ok('names are unique and plain (letters, digits, dashes)', new Set(out.map((x) => x.name)).size === out.length && out.every((x) => /^[a-z0-9-]+\.jpg$/.test(x.name)));
  ok('chunk: batches of ten for the share sheet', PH.SHARE_BATCH === 10 && PH.chunk(Array.from({ length: 23 }, (_, i) => i)).map((b) => b.length).join() === '10,10,3' && PH.chunk([]).length === 0);
}

/** A minimal zip reader for the test: end record → central directory → each local header and its bytes. */
function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  if (v.getUint32(end, true) !== 0x06054b50) throw new Error('no end record');
  const count = v.getUint16(end + 10, true), cdSize = v.getUint32(end + 12, true), cdAt = v.getUint32(end + 16, true);
  if (cdAt + cdSize !== end) throw new Error('directory does not end at the end record');
  const out = [];
  let at = cdAt;
  for (let i = 0; i < count; i++) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new Error('bad directory entry ' + i);
    const method = v.getUint16(at + 10, true), crc = v.getUint32(at + 16, true), size = v.getUint32(at + 20, true), usize = v.getUint32(at + 24, true), nameLen = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
    const name = Buffer.from(bytes.subarray(at + 46, at + 46 + nameLen)).toString('latin1');
    if (v.getUint32(local, true) !== 0x04034b50) throw new Error('bad local header ' + i);
    const lNameLen = v.getUint16(local + 26, true), lExtra = v.getUint16(local + 28, true);
    const lName = Buffer.from(bytes.subarray(local + 30, local + 30 + lNameLen)).toString('latin1');
    const data = bytes.subarray(local + 30 + lNameLen + lExtra, local + 30 + lNameLen + lExtra + size);
    out.push({ name, lName, method, crc, size, usize, data, lCrc: v.getUint32(local + 14, true), lSize: v.getUint32(local + 18, true) });
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  if (at !== end) throw new Error('directory size is wrong');
  return out;
}
const bytesOf = (s) => Uint8Array.from(Buffer.from(s, 'latin1'));

console.log('C. the zip');
{
  ok('crc32 matches the standard check value', PH.crc32(bytesOf('123456789')) === 0xCBF43926 && PH.crc32(new Uint8Array(0)) === 0 && PH.crc32(bytesOf('a')) === 0xE8B7BE43);
  const files = [{ name: 'progress-2026-09-01-front.jpg', bytes: bytesOf('\xFF\xD8first-photo\xFF\xD9') }, { name: 'progress-2026-10-01-side.jpg', bytes: Uint8Array.from({ length: 70000 }, (_, i) => (i * 31) & 255) }, { name: 'progress-2026-10-01-back.jpg', bytes: new Uint8Array(0) }];
  const zip = PH.zipStore(files, new Date(2026, 10, 29, 9, 30, 0));
  let got = null, err = '';
  try { got = unzip(zip); } catch (e) { err = e.message; }
  ok('it reads back as a zip with three entries', !!got && got.length === 3, err);
  ok('names survive, in order, the same in both headers', got && got.map((e) => e.name).join() === files.map((f) => f.name).join() && got.every((e) => e.name === e.lName));
  ok('every file is stored as it is (no compression), sizes right in both headers', got && got.every((e, i) => e.method === 0 && e.size === files[i].bytes.length && e.usize === e.size && e.lSize === e.size));
  ok('the bytes come back identical', got && got.every((e, i) => Buffer.compare(Buffer.from(e.data), Buffer.from(files[i].bytes)) === 0));
  ok('each checksum is the checksum of its bytes, in both headers', got && got.every((e) => e.crc === PH.crc32(e.data) && e.lCrc === e.crc));
  ok('control: a flipped byte no longer matches its checksum', (() => { const bad = zip.slice(); bad[60] ^= 1; const e = unzip(bad)[0]; return e.crc !== PH.crc32(e.data); })());
  ok('the archive is exactly headers + files + directory (no stray bytes)', zip.length === files.reduce((n, f) => n + 30 + f.name.length + f.bytes.length + 46 + f.name.length, 0) + 22);
  const frame = PH.zipFrame(files.map((f) => ({ name: f.name, size: f.bytes.length, crc: PH.crc32(f.bytes) })), new Date(2026, 10, 29, 9, 30, 0));
  ok('zipFrame gives the same archive when the UI interleaves the stored photos itself', (() => {
    const parts = [];
    files.forEach((f, i) => { parts.push(Buffer.from(frame.headers[i]), Buffer.from(f.bytes)); });
    parts.push(Buffer.from(frame.tail));
    return Buffer.compare(Buffer.concat(parts), Buffer.from(zip)) === 0 && frame.size === zip.length;
  })());
  ok('the date in the archive is the day it was saved', (() => { const v = new DataView(zip.buffer); const d = v.getUint16(12, true); return ((d >> 9) + 1980) === 2026 && ((d >> 5) & 15) === 11 && (d & 31) === 29; })());
  ok('no photos: still a valid, empty zip', PH.zipStore([], new Date()).length === 22 && unzip(PH.zipStore([], new Date())).length === 0);
  ok('a name with anything odd in it is written as plain characters', unzip(PH.zipStore([{ name: 'aé/b\n.jpg', bytes: bytesOf('x') }]))[0].name === 'a_/b_.jpg');
}

/* ---- the real UI in a vm ---- */
const JPEG = Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0, 0xFF, 0xDA, 0, 4, 0, 0, 0x12, 0xFF, 0xD9]);
const photoBytes = (n) => Uint8Array.from([0xFF, 0xD8, 0xFF, 0xDA, 0, 4, 0, 0, n & 255, (n >> 8) & 255, 0xFF, 0xD9]);
function load(o) {
  const rows = new Map(), toasts = [], errors = [], listeners = { document: {}, window: {} };
  const store = new Map(Object.entries(o.storage || {}));
  const els = { phBody: { className: '', innerHTML: '', textContent: '' }, phSave: { innerHTML: '' }, phCard: { set outerHTML(h) { els.cardHtml = h; } } };
  const shared = [], anchors = [], urls = [], revoked = [];
  const idb = {
    open() {
      const req = {};
      setImmediate(() => {
        req.result = {
          close() {}, createObjectStore() {},
          transaction() {
            const t = {};
            t.objectStore = () => ({
              put(rec) { rows.set(rec.id, rec); return { result: undefined }; },
              delete(id) { rows.delete(id); return { result: undefined }; },
              getAll() { return { result: [...rows.values()] }; },
            });
            setImmediate(() => t.oncomplete && t.oncomplete());
            return t;
          },
        };
        if (req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    },
  };
  const navigator = {};
  if (o.share) {
    navigator.canShare = (d) => !!(d && d.files && d.files.length && d.files.every((f) => o.share === 'all' || f.type === 'image/jpeg'));
    navigator.share = async (d) => { shared.push(d); };
  }
  const sandbox = {
    console, setTimeout: (fn, ms) => (ms >= 60000 ? revoked.push(fn) : setTimeout(fn, ms)), setImmediate, Uint8Array, Blob, File, Promise, JSON, Date, Math, Error, Number, String, navigator,
    URL: { createObjectURL: (b) => { urls.push(b); return 'blob:' + (urls.length - 1); }, revokeObjectURL() {} },
    indexedDB: idb,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); } },
    createImageBitmap: async () => ({ width: 800, height: 600, close() {} }),
    toast: (m) => toasts.push(m), toastErr: (m) => errors.push(m), todayKey: () => '2026-11-29',
    document: {
      readyState: 'complete', body: { appendChild() {} },
      addEventListener(t, fn) { (listeners.document[t] = listeners.document[t] || []).push(fn); },
      getElementById: (id) => els[id] || null,
      createElement: (tag) => (tag === 'a' ? (() => { const a = { style: {}, clicked: 0, click() { a.clicked++; }, remove() {} }; anchors.push(a); return a; })()
        : { getContext: () => ({ drawImage() {} }), toBlob(cb) { cb(new Blob([JPEG], { type: 'image/jpeg' })); } }),
    },
    addEventListener(t, fn) { (listeners.window[t] = listeners.window[t] || []).push(fn); },
  };
  sandbox.window = sandbox;
  sandbox.NBDDsAuth = { uid: () => o.uid || null };
  vm.createContext(sandbox);
  for (const f of ['measurements-logic.js', 'photos-logic.js', 'measurements-ui.js']) vm.runInContext(fs.readFileSync(path.join(DS, 'js', f), 'utf8'), sandbox, { filename: f });
  const fire = (where, type, ev) => (listeners[where][type] || []).forEach((fn) => fn(ev));
  for (const r of o.rows || []) rows.set(r.id, Object.assign({ pose: 'front', owner: null }, r));
  return { rows, toasts, errors, els, shared, anchors, urls, revoked, fire, click: (d) => fire('document', 'click', { target: { closest: () => ({ dataset: d }) } }) };
}
const rowsOf = (n, more) => Array.from({ length: n }, (_, i) => Object.assign({ id: 'ph_' + String(i).padStart(3, '0'), date: day(i), pose: ['front', 'side', 'back'][i % 3], blob: new Blob([photoBytes(i)], { type: 'image/jpeg' }) }, more || {}));

(async () => {
  console.log('D. the real measurements-ui.js');
  {
    const mine = rowsOf(23, { owner: 'A' });
    const theirs = [{ id: 'zz_other', date: day(1), pose: 'front', owner: 'B', blob: new Blob([photoBytes(999)], { type: 'image/jpeg' }) }];
    const a = load({ uid: 'A', storage: { nbd_last_uid: 'A' }, rows: mine.concat(theirs) });
    a.click({ msAction: 'saveall' });
    ok('the first tap says it is getting the photos ready', /Getting your photos ready/.test(a.els.cardHtml || '') || /Getting your photos ready/.test(a.els.phSave.innerHTML));
    await ready(a);
    const html = a.els.phSave.innerHTML;
    ok('then one row offers all 23 photos as a zip, named by today\'s date', /All 23 photos in one zip file/.test(html) && /daily-success-photos-2026-11-29\.zip/.test(html) && /data-ms-action="zip-dl"/.test(html), html.slice(0, 200));
    ok('no share buttons where the browser cannot share files', !/zip-sh/.test(html) && !/batch-sh/.test(html));
    ok('the row says how big the file is (small: KB, never "0.0 MB")', /\.zip · 1 KB</.test(html), (html.match(/\.zip[^<]*/) || [''])[0]);
    const big = load({ uid: null, rows: [0, 1].map((i) => ({ id: 'big' + i, date: day(i), pose: 'front', blob: new Blob([new Uint8Array(600 * 1024)], { type: 'image/jpeg' }) })) });
    big.click({ msAction: 'saveall' });
    await ready(big);
    ok('...and in MB once it is that big', /\.zip · 1\.2 MB</.test(big.els.phSave.innerHTML), (big.els.phSave.innerHTML.match(/\.zip[^<]*/) || [''])[0]);
    a.click({ msAction: 'zip-dl' });
    ok('Download hands the browser one file with that name', a.anchors.length === 1 && a.anchors[0].download === 'daily-success-photos-2026-11-29.zip' && a.anchors[0].clicked === 1 && /^blob:[0-9]+$/.test(a.anchors[0].href));
    ok('...and its address is released later (iOS reads it late)', a.revoked.length === 1);
    const zipBytes = new Uint8Array(await a.urls[Number(a.anchors[0].href.slice(5))].arrayBuffer());   // the blob behind the link the browser was given
    let entries = null, err = '';
    try { entries = unzip(zipBytes); } catch (e) { err = e.message; }
    ok('the file the browser gets is a real zip of the 23 stored photos', !!entries && entries.length === 23 && entries.every((e) => e.crc === PH.crc32(e.data) && e.method === 0), err);
    ok('...each byte for byte what is in the phone\'s store, oldest first', !!entries && (await Promise.all(mine.map(async (r, i) => Buffer.compare(Buffer.from(entries[i].data), Buffer.from(await r.blob.arrayBuffer())) === 0))).every(Boolean));
    ok('...named by day and pose', !!entries && entries[0].name === 'progress-' + day(0) + '-front.jpg' && entries[1].name === 'progress-' + day(1) + '-side.jpg');
    ok('another account\'s photo on the same phone is not in it', !!entries && !entries.some((e) => Buffer.from(e.data).includes(Buffer.from(photoBytes(999).subarray(8, 10)))) && entries.length === 23);
    ok('nothing was sent anywhere: no share, no error', a.shared.length === 0 && a.errors.length === 0);
    a.click({ msAction: 'saveall' });
    ok('a second tap closes the panel', /aria-expanded="false"/.test(a.els.cardHtml) && !/ms-save-list/.test(a.els.cardHtml));

    const b = load({ uid: 'A', storage: { nbd_last_uid: 'A' }, rows: mine, share: 'images' });
    b.click({ msAction: 'saveall' });
    await ready(b);
    const hb = b.els.phSave.innerHTML;
    ok('a phone that can share image files: three batches (10, 10, 3)', (hb.match(/data-ms-action="batch-sh"/g) || []).length === 3 && /Photos 1 to 10/.test(hb) && /Photos 11 to 20/.test(hb) && /Photos 21 to 23/.test(hb), hb.slice(0, 300));
    ok('...the zip is download-only there (that phone cannot share a zip)', !/zip-sh/.test(hb) && /zip-dl/.test(hb));
    b.click({ msAction: 'batch-sh', i: '2' });
    await until(() => b.shared.length === 1);
    ok('a batch tap opens the share sheet with exactly that batch, as JPEG files', b.shared.length === 1 && b.shared[0].files.length === 3 && b.shared[0].files.every((f) => f.type === 'image/jpeg' && /^progress-.*\.jpg$/.test(f.name)));
    b.click({ msAction: 'batch-sh', i: '0' });
    await until(() => b.shared.length === 2);
    ok('...ten at a time, never more', b.shared[1].files.length === 10);

    const c = load({ uid: 'A', storage: { nbd_last_uid: 'A' }, rows: mine, share: 'all' });
    c.click({ msAction: 'saveall' });
    await ready(c);
    ok('a phone that can share any file also gets "Share / Save to Files" for the zip', /data-ms-action="zip-sh"/.test(c.els.phSave.innerHTML));
    c.click({ msAction: 'zip-sh' });
    await until(() => c.shared.length === 1);
    ok('...which shares the one zip file', c.shared.length === 1 && c.shared[0].files.length === 1 && c.shared[0].files[0].name === 'daily-success-photos-2026-11-29.zip');

    const none = load({ uid: null, rows: [] });
    none.click({ msAction: 'saveall' });
    await ready(none);
    ok('no photos yet: it says so, and offers nothing to download', /No photos to save yet/.test(none.els.phSave.innerHTML) && !/zip-dl/.test(none.els.phSave.innerHTML));
    none.click({ msAction: 'zip-dl' });
    ok('...and a stray Download tap does nothing', none.anchors.length === 0);

    // the cap, through the real "add a photo" path
    const full = load({ uid: 'A', storage: { nbd_last_uid: 'A' }, rows: rowsOf(60, { owner: 'A' }) });
    full.click({ msAction: 'pose', pose: 'front' });
    await until(() => /photos/.test(full.els.phBody.innerHTML));
    ok('near the cap the card says so before anything is removed', /60 of 60 photos/.test(full.els.phBody.innerHTML) && /never your first of each pose/.test(full.els.phBody.innerHTML) && /Save all photos first/.test(full.els.phBody.innerHTML));
    full.fire('document', 'change', { target: { id: 'phFile', files: [{}], value: 'x' } });
    await until(() => full.toasts.length + full.errors.length > 0);
    ok('adding the 61st photo keeps 60', full.rows.size === 60, String(full.rows.size));
    ok('...the first front, side and back photos are still there', full.rows.has('ph_000') && full.rows.has('ph_001') && full.rows.has('ph_002'));
    ok('...the oldest other photo went instead', !full.rows.has('ph_003') && full.rows.has('ph_004'));
    ok('...and the phone says what it removed', full.toasts.some((t) => /1 older one was removed/.test(t) && /never your first of a pose/.test(t)), full.toasts.join(' | '));
    const few = load({ uid: 'A', storage: { nbd_last_uid: 'A' }, rows: rowsOf(5, { owner: 'A' }) });
    few.click({ msAction: 'pose', pose: 'front' });
    await until(() => /photos/.test(few.els.phBody.innerHTML));
    ok('control: with a few photos there is no cap note, and adding one removes nothing', !/of 60 photos/.test(few.els.phBody.innerHTML) && (await (async () => { few.fire('document', 'change', { target: { id: 'phFile', files: [{}], value: 'x' } }); await until(() => few.toasts.length + few.errors.length > 0); return few.rows.size === 6 && few.toasts.includes('Photo saved on this phone'); })()));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
