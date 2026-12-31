/**
 * job-clip-store.js: keeps a recorded walkthrough video on the phone until it has uploaded (flag jobClips,
 * 2026-12-29), so closing the app does not lose it.
 *
 * Why not the photo queue (photo-queue-store.js): that one holds 80 MB in all, sized for pictures, reads every row
 * into memory to drain, and its drain uploads what it finds as a photo. One video would fill it and push photos out.
 * So videos get a database of their own, and the photo queue is not touched.
 *
 * A video is cut into 4 MB pieces, one row each, so neither saving nor reading holds the whole file in memory twice.
 * Pieces are bytes, not Blobs: iPhones have lost Blobs kept across a restart. The `clips` row is written LAST, so a
 * video that did not fit is never listed as kept: put() answers false and what was written of it is taken out again.
 * Rows carry the person who recorded them; list() gives back only theirs.
 *
 * Everything resolves; nothing throws at the caller. false or [] means "not kept", and the screen says so.
 */
(function (root) {
  'use strict';
  if (!root || root.NBDClipStore) return;

  var DB = 'nbd-clip-queue-db', PIECE = 4 * 1024 * 1024;
  var MAX_BYTES = 300 * 1024 * 1024; // all kept videos together
  var opening = null;

  function open() {
    if (opening) return opening;
    var p = new Promise(function (resolve, reject) {
      var req = root.indexedDB.open(DB, 1);
      req.onupgradeneeded = function () {
        req.result.createObjectStore('clips', { keyPath: 'id' });
        req.result.createObjectStore('pieces'); // key [clip id, n]
      };
      req.onsuccess = function () {
        var db = req.result;
        db.onclose = db.onversionchange = function () { opening = null; try { db.close(); } catch (e) { /* closed */ } };
        resolve(db);
      };
      req.onerror = function () { reject(req.error || new Error('storage failed')); };
      req.onblocked = function () { reject(new Error('storage blocked')); };
    });
    opening = p;
    p.catch(function () { if (opening === p) opening = null; }); // a failed open is tried again next time
    return p;
  }
  /** One transaction; resolves with fn's request result once it is COMMITTED (a full phone fails at commit). */
  function tx(stores, mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(stores, mode), req = fn(t);
        t.oncomplete = function () { resolve(req ? req.result : undefined); };
        t.onabort = t.onerror = function () { reject(t.error || new Error('storage failed')); };
      });
    });
  }
  function piecesOf(id) { return root.IDBKeyRange.bound([id, 0], [id, Infinity]); }

  function rows() { return tx(['clips'], 'readonly', function (t) { return t.objectStore('clips').getAll(); }); }

  /** Room for it? The browser's own estimate, with a fifth to spare; unknown counts as yes and put() finds out. */
  function room(bytes) {
    return rows().then(function (list) {
      if (list.reduce(function (n, r) { return n + (r.bytes || 0); }, bytes) > MAX_BYTES) return false;
      var s = root.navigator && root.navigator.storage;
      if (!s || !s.estimate) return true;
      return s.estimate().then(function (e) { return !e || !e.quota || e.quota - (e.usage || 0) > bytes * 1.2; }, function () { return true; });
    });
  }

  /** Keep a video: row = { id, uid, leadId, type, seconds, takenAtMs }. true only when all of it is on the phone. */
  async function put(row, blob) {
    try {
      if (!row || !row.id || !row.uid || !(await room(blob.size))) return false;
      try { if (root.navigator.storage && root.navigator.storage.persist) await root.navigator.storage.persist(); } catch (e) { /* asked */ }
      var n = 0;
      for (var at = 0; at < blob.size; at += PIECE, n++) {
        var bytes = await blob.slice(at, at + PIECE).arrayBuffer();
        await tx(['pieces'], 'readwrite', function (t) { t.objectStore('pieces').put(bytes, [row.id, n]); });
      }
      await tx(['clips'], 'readwrite', function (t) { t.objectStore('clips').put(Object.assign({}, row, { bytes: blob.size, pieces: n })); });
      return true;
    } catch (e) {
      console.warn('[clip store] not kept:', e && (e.name || e.message));
      if (row && row.id) await remove(row.id);
      return false;
    }
  }
  /** The file again, or null when any piece is missing or short. */
  async function read(id) {
    try {
      var row = await tx(['clips'], 'readonly', function (t) { return t.objectStore('clips').get(id); });
      if (!row) return null;
      var parts = [];
      for (var n = 0; n < row.pieces; n++) {
        var b = await tx(['pieces'], 'readonly', function (t) { return t.objectStore('pieces').get([id, n]); });
        if (!b) return null;
        parts.push(new Blob([b]));
      }
      var out = new Blob(parts, { type: row.type });
      return out.size === row.bytes ? out : null;
    } catch (e) { return null; }
  }
  function remove(id) {
    return tx(['clips', 'pieces'], 'readwrite', function (t) { t.objectStore('clips').delete(id); t.objectStore('pieces').delete(piecesOf(id)); })
      .then(function () { return true; }, function () { return false; });
  }
  function list(uid) {
    return rows().then(function (all) { return all.filter(function (r) { return uid && r.uid === uid; }); }, function () { return []; });
  }

  root.NBDClipStore = { put: put, read: read, remove: remove, list: list };
})(typeof window !== 'undefined' ? window : null);
