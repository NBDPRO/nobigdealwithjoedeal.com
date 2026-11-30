/**
 * photos-logic.js — the pure rules behind the progress photos (Daily Success
 * roadmap, Horizon 2 item 4). The browser side (photos-ui in
 * measurements-ui.js) does the canvas and IndexedDB work; this file holds what
 * can be tested without a browser:
 *
 *   stripJpegMetadata   drops every EXIF / XMP / GPS / comment segment from a
 *                       JPEG (APP1-APP15 and COM), keeping the picture. The
 *                       UI re-encodes through a canvas first, which already
 *                       discards metadata; this is the second, checkable lock
 *                       (a camera shot can carry GPS coordinates of the gym
 *                       or home), run on the bytes that are actually stored.
 *   hasMetadata         true when any such segment is present
 *   fitSize             scale-down dimensions (long edge <= max)
 *   makeRecord          the row stored in IndexedDB (no URL, no token, no
 *                       path: the photo bytes are the only payload)
 *   visible             which photos THIS account may see: each row records the
 *                       account that took it (owner). A row is shown only to its
 *                       owner, and only once the phone's recorded last account
 *                       (nbd_last_uid) is that same account, i.e. the shared-device
 *                       purge has settled. Rows from before owners existed (no
 *                       owner) are claimed by the first settled account to look.
 *   firstAndLatest      the oldest and newest photo of a pose, for the
 *                       side-by-side compare
 *   prune               the newest MAX_PHOTOS, and always the first photo of each pose
 *   exportList / zipFrame / zipStore / chunk
 *                       "Save all photos": file names, a .zip built on the device
 *                       (stored, no compression library) and share-sheet batches
 *
 * Photos are never uploaded: no Storage path, no download URL. The only way one
 * leaves the browser is the person saving it to their own Photos / Files.
 *
 * Exposed as window.NBDPhotos and module.exports (tests).
 */
(function (root) {
  'use strict';

  const POSES = [
    { id: 'front', label: 'Front' },
    { id: 'side', label: 'Side' },
    { id: 'back', label: 'Back' },
  ];
  const MAX_EDGE = 1280;
  const MAX_PHOTOS = 60;
  const MAX_BYTES = 1500000;   // per photo after re-encode; the UI lowers quality until it fits

  const validYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const validPose = (p) => POSES.some((x) => x.id === p);

  /**
   * Walks the JPEG segments. Returns { out, removed } where `out` is a new
   * Uint8Array without metadata segments, or null when the bytes are not a
   * well-formed JPEG (the caller then refuses to store them).
   */
  function stripJpegMetadata(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
    const parts = [bytes.subarray(0, 2)];
    let removed = 0;
    let i = 2;
    while (i < bytes.length) {
      if (bytes[i] !== 0xFF) return null;
      while (bytes[i + 1] === 0xFF) i++;               // fill bytes
      const m = bytes[i + 1];
      if (m === undefined) return null;
      if (m === 0xD9) { parts.push(bytes.subarray(i, i + 2)); i += 2; break; }
      if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { parts.push(bytes.subarray(i, i + 2)); i += 2; continue; }
      if (i + 3 >= bytes.length) return null;
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (len < 2 || i + 2 + len > bytes.length) return null;
      const end = i + 2 + len;
      if (m === 0xDA) { parts.push(bytes.subarray(i)); i = bytes.length; break; }   // scan data to EOF, untouched
      const meta = (m >= 0xE1 && m <= 0xEF) || m === 0xFE;
      if (meta) removed++; else parts.push(bytes.subarray(i, end));
      i = end;
    }
    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return { out, removed };
  }

  function hasMetadata(bytes) {
    const r = stripJpegMetadata(bytes);
    return r ? r.removed > 0 : false;
  }

  function fitSize(w, h, max) {
    const m = max || MAX_EDGE;
    if (!(w > 0) || !(h > 0)) return null;
    const k = Math.min(1, m / Math.max(w, h));
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  }

  function makeRecord(o) {
    if (!o || !validYmd(o.date) || !validPose(o.pose) || !o.blob) return null;
    const id = 'ph_' + o.date.replace(/-/g, '') + '_' + (o.nonce || Math.random().toString(36).slice(2, 8));
    return { id, date: o.date, pose: o.pose, w: o.w | 0, h: o.h | 0, bytes: o.bytes | 0, owner: typeof o.owner === 'string' && o.owner ? o.owner : null, blob: o.blob };
  }

  /**
   * { show, claim, hidden }. uid = the signed-in account (null: nobody known), last = nbd_last_uid.
   *   - a signed-in account whose switch has not settled (last !== uid) sees NOTHING: the previous
   *     account's data may still be on the phone, and an owner match alone is not proof it was purged
   *   - a settled account sees its own rows, plus legacy ownerless rows (which it then claims)
   *   - nobody known sees only ownerless rows
   */
  function visible(list, uid, last) {
    const rows = (list || []).filter(Boolean);
    const known = typeof uid === 'string' && uid !== '';
    if (known && last !== uid) return { show: [], claim: [], hidden: rows.length };
    const show = rows.filter((p) => (known ? (!p.owner || p.owner === uid) : !p.owner));
    const claim = known ? show.filter((p) => !p.owner) : [];
    return { show, claim, hidden: rows.length - show.length };
  }

  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);

  function firstAndLatest(list, pose) {
    const s = (list || []).filter((p) => p && p.pose === pose && validYmd(p.date)).sort(byDate);
    if (s.length < 2) return null;
    return { first: s[0], latest: s[s.length - 1] };
  }

  /**
   * The ids of the first (oldest) photo of each pose, per account: the "before" pictures. The cap never removes them, so
   * "Then and now" always has its "then" (2026-11-29; the cap used to delete the oldest first, the before picture included).
   */
  function firstIds(list) {
    const first = new Map();
    (list || []).filter(Boolean).slice().sort(byDate).forEach((p) => {
      const k = (p.owner || '') + '|' + p.pose;
      if (!first.has(k)) first.set(k, p.id);
    });
    return new Set(first.values());
  }

  /** The ids to delete so no more than MAX_PHOTOS remain: the oldest go first, except the first photo of each pose. */
  function prune(list, max) {
    const cap = max || MAX_PHOTOS;
    const s = (list || []).filter(Boolean).sort(byDate);
    let over = s.length - cap;
    if (over <= 0) return [];
    const keep = firstIds(s);
    const out = [];
    for (const p of s) {
      if (over <= 0) break;
      if (keep.has(p.id)) continue;
      out.push(p.id);
      over--;
    }
    return out;
  }

  // ── saving photos out of the browser ("Save all photos") ───────────────
  // The photos have exactly one copy, in this browser's IndexedDB. Saving them out is the backup: one .zip with every
  // photo, or (where the phone can share image files) batches handed to the share sheet. Still nothing is uploaded.
  const SHARE_BATCH = 10;

  /** 'progress-2026-10-22-front.jpg'; another photo of the same day and pose gets -2, -3 ... (`used`: a Set the caller keeps). */
  function fileName(rec, used) {
    const base = 'progress-' + (validYmd(rec && rec.date) ? rec.date : 'undated') + '-' + (validPose(rec && rec.pose) ? rec.pose : 'photo');
    let name = base + '.jpg';
    for (let n = 2; used && used.has(name); n++) name = base + '-' + n + '.jpg';
    if (used) used.add(name);
    return name;
  }

  /** Oldest first, each with the file name it is saved under. */
  function exportList(list) {
    const used = new Set();
    return (list || []).filter((p) => p && p.blob).slice().sort(byDate).map((p) => ({ photo: p, name: fileName(p, used) }));
  }

  function chunk(list, size) {
    const n = Math.max(1, size || SHARE_BATCH), out = [];
    for (let i = 0; i < (list || []).length; i += n) out.push(list.slice(i, i + n));
    return out;
  }

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  /** CRC-32 (the zip checksum) of a Uint8Array. */
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /**
   * The framing of a .zip whose files are stored as they are (method 0: a JPEG does not compress further).
   * files: [{ name, size, crc }] in order. Returns { headers: [Uint8Array], tail: Uint8Array, size }: the archive is
   * header 0, file 0's bytes, header 1, file 1's bytes ... then the tail, so the UI can hand the stored Blobs straight
   * to `new Blob([...])` and no photo is ever copied into memory twice. Plain ASCII names, no ZIP64 (60 photos of
   * 1.5 MB are far under 4 GB).
   */
  function zipFrame(files, when) {
    const d = when instanceof Date && !isNaN(when.getTime()) ? when : new Date(1980, 0, 1);
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const ascii = (s) => Uint8Array.from(String(s), (ch) => { const c = ch.charCodeAt(0); return c > 31 && c < 127 ? c : 95; });
    const headers = [], central = [];
    let offset = 0;
    for (const f of files || []) {
      const name = ascii(f.name), size = f.size >>> 0, crc = f.crc >>> 0;
      const h = new DataView(new ArrayBuffer(30 + name.length));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 10, true); h.setUint16(6, 0, true); h.setUint16(8, 0, true);
      h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
      h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      const hb = new Uint8Array(h.buffer); hb.set(name, 30);
      headers.push(hb);
      const c = new DataView(new ArrayBuffer(46 + name.length));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 10, true); c.setUint16(8, 0, true); c.setUint16(10, 0, true);
      c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true);
      c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);   // extra, comment, disk and attributes stay 0
      const cb = new Uint8Array(c.buffer); cb.set(name, 46);
      central.push(cb);
      offset += hb.length + size;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const tail = new Uint8Array(cdSize + 22);
    let at = 0;
    for (const c of central) { tail.set(c, at); at += c.length; }
    const e = new DataView(tail.buffer, cdSize, 22);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, central.length, true); e.setUint16(10, central.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    return { headers, tail, size: offset + tail.length };
  }

  /** The whole archive as one Uint8Array, from [{ name, bytes }] (tests, and small archives). */
  function zipStore(entries, when) {
    const list = (entries || []).filter((x) => x && x.bytes);
    const frame = zipFrame(list.map((x) => ({ name: x.name, size: x.bytes.length, crc: crc32(x.bytes) })), when);
    const out = new Uint8Array(frame.size);
    let at = 0;
    list.forEach((x, i) => { out.set(frame.headers[i], at); at += frame.headers[i].length; out.set(x.bytes, at); at += x.bytes.length; });
    out.set(frame.tail, at);
    return out;
  }

  const api = { POSES, MAX_EDGE, MAX_PHOTOS, MAX_BYTES, SHARE_BATCH, validPose, stripJpegMetadata, hasMetadata, fitSize, makeRecord, visible, firstAndLatest, firstIds, prune, fileName, exportList, chunk, crc32, zipFrame, zipStore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDPhotos = api;
})(typeof window !== 'undefined' ? window : null);
