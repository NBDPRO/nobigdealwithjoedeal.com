/**
 * offline-sync-status.js — "N changes waiting to sync" for the installed app.
 *
 * Since 2026-10-04 Firestore runs with a persistent on-phone cache
 * (nbd-auth.js _firestoreCacheChoice): a write made with no signal is stored
 * in IndexedDB and sent when the phone is back online — even after iOS kills
 * the app in between. This module makes that state VISIBLE and keeps the app
 * from claiming more than is true:
 *
 *   - countPending(): how many write batches Firestore is still holding for
 *     this user, read from the SDK's own IndexedDB mutation queue — the one
 *     number that survives an app kill (there is no public SDK API for it).
 *     null when it cannot be known (memory cache, no IndexedDB, blocked).
 *   - THE sync / connection indicator (one element, #nbdSyncBadge, one live region): a small pill while changes
 *     wait on a working link, and a full-width strip across the top (.is-strip) when the phone is offline or the
 *     signal is weak. It replaces offline-banner.js, which drew a second notice with its own count beside the
 *     pill; now only one can exist and its number is pending() read at the moment it is painted.
 *     Since 2026-12-29 the same element also counts the photos still on this phone (photo-queue-recovery.js
 *     status()). With no signal the strip counts them too. With signal, photos that failed or have not moved for 30 s
 *     put up a bar with one Try again button (.is-photos, low on the screen: a photo that keeps failing must not cover
 *     the header for good). It is gone when the phone holds none.
 *     Stage moves made with no signal (stage-outbox.js) count as changes. One that was dropped because the record had
 *     moved on puts up the same low bar, saying so, with an OK button; it stays until it is tapped.
 *   - settle(writePromise): for save handlers. A Firestore write promise only
 *     resolves when the SERVER acknowledges it, so offline an `await`ed save
 *     never finishes and the Save button spins forever. settle() resolves
 *     'synced' on the ack, or 'queued' as soon as the device is offline (or
 *     after a short wait) — the write itself carries on and syncs later.
 *   - toastText(msg, type): a success toast that says "saved" while writes
 *     are pending becomes "Saved on phone — will sync" (window.showToast on
 *     the dashboard and the customer page runs every message through it).
 *
 * Classic script (no SDK import): reaches Firestore through
 * window.NBDFirestoreSync, which nbd-auth.js publishes. Exposed as
 * window.NBDOfflineSync. No inline handlers; styles live in
 * css/offline-sync.css.
 */
(function () {
  'use strict';
  if (window.NBDOfflineSync) return;

  const POLL_MS = 4000;
  const SETTLE_MS = 4000;
  const COUNT_TIMEOUT_MS = 2000;
  // Saves that have waited this long without the waiting count dropping, on a phone that says it is online, mean a
  // weak signal: one bar of LTE is "online", and iOS has no connection API to say otherwise.
  const WEAK_AFTER_MS = 30000;
  // The 30 s above counts saves that did not move while the page was being WATCHED. A page nobody looked at for this
  // long (a locked phone, another app in front) ran no poll, so the clock starts again when it is back.
  const UNWATCHED_MS = 3 * POLL_MS;
  const SAVED_ON_PHONE = 'Saved on phone — will sync';

  let _count = null;        // last count read from the mutation queue
  let _hint = 0;            // writes settle() reported as queued, not yet acked
  let _waiting = false;     // a waitForPendingWrites() is in flight
  let _shellAsked = false;
  let _since = 0;           // when the waiting count last moved (restarts when it drops); 0 = nothing waiting
  let _last = 0;
  let _seen = 0;            // when the indicator was last worked out
  let _photos = { waiting: 0, failed: 0, memory: 0 };   // photos still on this phone
  let _photosAt = 0;        // when that count last dropped (or began)
  let _photosAsked = false; // the photo tools were asked for, to send what an earlier visit left
  let _retrying = false;

  // Stage moves waiting on this phone, and what to tell the person about one that was dropped.
  function _moves() { try { return window.NBDStageOutbox ? window.NBDStageOutbox.count() : 0; } catch (_) { return 0; } }
  function _dropped() { try { return window.NBDStageOutbox ? window.NBDStageOutbox.notice() : null; } catch (_) { return null; } }

  function _online() {
    return !(typeof navigator !== 'undefined' && navigator.onLine === false);
  }

  function _uid() {
    const u = window._user || (window._auth && window._auth.currentUser) || null;
    return (u && u.uid) || null;
  }

  // The SDK's database for the default app: 'firestore/' + persistenceKey +
  // '/' + projectId + '/main' (firebase-firestore 10.12.2,
  // __PRIVATE_indexedDbStoragePrefix). Batches live in its 'mutations'
  // store, one row per write/batch, removed when the server acknowledges.
  function dbName() {
    const app = window._firebaseApp;
    const pid = app && app.options && app.options.projectId;
    return pid ? 'firestore/[DEFAULT]/' + pid + '/main' : null;
  }

  function cacheMode() {
    try {
      const s = window.NBDFirestoreSync;
      return (s && typeof s.cacheMode === 'function') ? s.cacheMode() : (window.__NBD_FS_CACHE || 'memory');
    } catch (_) { return 'memory'; }
  }

  /**
   * Pending write batches in Firestore's on-phone queue. opts.anyUser counts
   * every account's (sign-out uses it: after signOut there is no uid).
   * Resolves a number, or null when unknowable. Never rejects; never creates
   * the database (an upgrade it would trigger is aborted).
   */
  function countPending(opts) {
    const anyUser = !!(opts && opts.anyUser);
    return new Promise((resolve) => {
      let finished = false;
      const done = (v) => { if (!finished) { finished = true; resolve(v); } };
      setTimeout(() => done(null), COUNT_TIMEOUT_MS);
      if (cacheMode() === 'memory') { done(null); return; }
      const name = dbName();
      const idb = window.indexedDB;
      if (!name || !idb || typeof idb.open !== 'function') { done(null); return; }
      const uid = _uid();
      if (!anyUser && !uid) { done(null); return; }
      let created = false;
      let req;
      try { req = idb.open(name); } catch (_) { done(null); return; }
      req.onupgradeneeded = (e) => {
        // No Firestore database yet: nothing can be pending. Abort so that
        // looking never leaves an empty v1 database for the SDK to trip on.
        created = true;
        try { e.target.transaction.abort(); } catch (_) {}
      };
      req.onblocked = () => done(null);
      req.onerror = () => done(created ? 0 : null);
      req.onsuccess = () => {
        const db = req.result;
        const close = () => { try { db.close(); } catch (_) {} };
        try { db.onversionchange = close; } catch (_) {}
        if (created || !db.objectStoreNames.contains('mutations')) { close(); done(0); return; }
        let n = 0;
        try {
          const tx = db.transaction('mutations', 'readonly');
          const cur = tx.objectStore('mutations').openCursor();
          cur.onsuccess = () => {
            const c = cur.result;
            if (!c) return;
            const v = c.value || {};
            if (anyUser || v.userId === uid) n++;
            c.continue();
          };
          tx.oncomplete = () => { close(); done(n); };
          tx.onerror = () => { close(); done(null); };
          tx.onabort = () => { close(); done(null); };
        } catch (_) { close(); done(null); }
      };
    });
  }

  function _queued() { return Math.max(typeof _count === 'number' ? _count : 0, _hint); }   // Firestore's own
  function pending() { return _queued() + _moves(); }

  // A slow-link estimate alone is only trusted on a phone: Chrome on a desktop or a VPN can report 2g or a high
  // round trip and would keep the strip up while idle.
  function _phone() {
    try { return !!(window.matchMedia && window.matchMedia('(pointer:coarse)').matches); } catch (_) { return false; }
  }
  function _weakLink() {
    try {
      const c = navigator.connection;
      if (!c || !_phone()) return false;
      if (c.effectiveType === 'slow-2g' || c.effectiveType === '2g') return true;
      return typeof c.rtt === 'number' && c.rtt >= 1500;
    } catch (_) { return false; }
  }

  // Photos on this phone. The customer page has no photo tools until they are needed, so photos a closed app left
  // behind would sit there unseen: the queue's own counter says there are some, and loading the tools sends them.
  async function _readPhotos() {
    const R = window.NBDPhotoQueueRecovery;
    if (!R || typeof R.status !== 'function') {
      let left = 0;
      try { left = parseInt(window.localStorage.getItem('nbd_photo_queue_last_known_size'), 10) || 0; } catch (_) {}
      if (left > 0 && !_photosAsked && _uid() && window.ScriptLoader && typeof window.ScriptLoader.loadBundle === 'function') {
        _photosAsked = true;
        window.ScriptLoader.loadBundle('photos');
      }
      return;
    }
    let s = null;
    try { s = await R.status(); } catch (_) {}
    if (!s) return;   // unknown: keep what was last known
    if (!s.waiting) _photosAt = 0;
    else if (!_photosAt || s.waiting < _photos.waiting || !_online()) _photosAt = Date.now();   // back online: the clock starts again
    _photos = s;
  }

  // '' none to speak of, 'pill' they are on their way, 'stuck' they need signal or a tap. A photo sent within one
  // poll is never mentioned: with signal each shot is on the phone for a second or two.
  function _photoMode(now) {
    if (!_photos.waiting) return '';
    if (_photos.failed || !_online() || now - _photosAt >= WEAK_AFTER_MS) return 'stuck';
    return now - _photosAt >= POLL_MS ? 'pill' : '';
  }

  async function _tryPhotos() {
    const R = window.NBDPhotoQueueRecovery;
    if (_retrying || !R || typeof R.retry !== 'function') return;
    _retrying = true;
    render();
    try { await R.retry(); } catch (_) {}
    _retrying = false;
    await _readPhotos();
    render();
  }

  // What the indicator is: 'offline' and 'weak' are the strip, 'syncing' the pill, '' nothing to say.
  function _mode(now, n) {
    if (_seen && now - _seen > UNWATCHED_MS) _since = 0;
    _seen = now;
    if (!_online()) { _since = 0; _last = 0; return 'offline'; }   // the clock starts again on reconnect
    // The clock measures saves NOT moving: it restarts whenever the waiting count drops (they are syncing), so a
    // rep saving steadily on a good link never sees "weak signal".
    if (n === 0) _since = 0;
    else if (!_since || n < _last) _since = now;
    _last = n;
    if (_weakLink() || (n > 0 && now - _since >= WEAK_AFTER_MS)) return 'weak';
    return n > 0 ? 'syncing' : '';
  }

  function _text(mode, n, photos) {
    if (photos) {
      const one = photos.waiting === 1 && !n;
      const what = photos.waiting + ' photo' + (photos.waiting === 1 ? '' : 's') + (n ? ' and ' + n + ' change' + (n === 1 ? '' : 's') : '');
      if (mode === 'syncing') return what + ' waiting to upload';
      const lead = mode === 'offline' ? 'You\'re offline. ' : mode === 'weak' ? 'Weak signal. ' : '';
      return lead + what + (one ? ' is' : ' are') + ' waiting on this phone'
        + (photos.failed ? '. ' + photos.failed + ' did not upload.' : mode === 'photos' ? '.' : ' and will upload when ' + (mode === 'offline' ? 'you reconnect.' : 'the signal improves.'))
        + (photos.memory ? ' Keep this page open.' : '');
    }
    const some = (n === 1 ? '1 change is' : n + ' changes are') + ' saved on this phone and will sync when ';
    if (mode === 'syncing') return n + ' change' + (n === 1 ? '' : 's') + ' waiting to sync';
    if (mode === 'offline') return n > 0 ? 'You\'re offline. ' + some + 'you reconnect.' : 'You\'re offline. Saves will queue and sync when you reconnect.';
    return n > 0 ? 'Weak signal. ' + some + 'the signal improves.' : 'Weak signal. Saves may be slow; they are kept on this phone until they sync.';
  }

  // The strip's height (its padding already includes the notch) for the fixed things that must sit below it,
  // as --nbd-top-chrome on :root: the top edge's counterpart of --nbd-bottom-chrome (fab-stack-coordinator.js).
  // Removed, not set to 0, when there is no strip, so a reader's own var() fallback applies.
  function _chrome(el) {
    const st = document.documentElement && document.documentElement.style;
    if (!st) return;
    const h = el && el.offsetHeight;
    if (h) st.setProperty('--nbd-top-chrome', h + 'px'); else st.removeProperty('--nbd-top-chrome');
  }

  // The words, and one button beside them: Try again for photos, OK for a dropped move. The button stays the same
  // element while it is up, so a tap or the keyboard's place on it is not lost when the count changes.
  let _retryBtn = null, _retryWords = null, _onButton = null;
  function _paintButton(el, text, label, onTap) {
    _onButton = onTap;
    if (!_retryBtn) {
      el.textContent = '';
      _retryWords = document.createElement('span');
      _retryBtn = document.createElement('button');
      _retryBtn.type = 'button';
      _retryBtn.className = 'nbd-sync-retry';
      _retryBtn.addEventListener('click', () => { if (_onButton) _onButton(); });
      el.appendChild(_retryWords);
      el.appendChild(_retryBtn);
    }
    if (_retryWords.textContent !== text) _retryWords.textContent = text;
    if (_retryBtn.textContent !== label) _retryBtn.textContent = label;
    _retryBtn.disabled = label === 'Trying…';
  }

  function render() {
    if (typeof document === 'undefined' || !document.body) return;
    const n = pending();
    const now = Date.now();
    const pm = _photoMode(now);
    let mode = _mode(now, n);
    if (pm === 'stuck' && (!mode || mode === 'syncing')) mode = 'photos';   // offline and weak already say why
    else if (pm && !mode) mode = 'syncing';
    const dropped = mode === 'offline' ? null : _dropped();
    if (dropped) mode = 'dropped';
    let el = document.getElementById('nbdSyncBadge');
    // Hidden = emptied, so the next time it shows, the words are a change a live region announces.
    if (!mode) { if (el) { el.hidden = true; if (el.textContent) el.textContent = ''; } _retryBtn = null; _chrome(null); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'nbdSyncBadge';
      el.className = 'nbd-sync-badge';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    const text = dropped ? dropped.text : _text(mode, n, pm ? _photos : null);
    const strip = mode === 'offline' || mode === 'weak';
    // A live region announces a rewrite even of the same words: write only on a change.
    // No button with no signal: there is nothing to try, and they go by themselves when it is back.
    if (dropped) _paintButton(el, text, 'OK', () => window.NBDStageOutbox.dismiss(dropped.id));
    else if (pm && (mode === 'photos' || mode === 'weak')) _paintButton(el, text, _retrying ? 'Trying…' : 'Try again', _tryPhotos);
    else {
      _retryBtn = null;
      if (el.textContent !== text) el.textContent = text;
    }
    el.classList.toggle('is-strip', strip);
    el.classList.toggle('is-photos', mode === 'photos' || mode === 'dropped');   // the low bar
    el.setAttribute('data-state', mode);
    el.hidden = false;
    _chrome(strip ? el : null);
  }

  function _waitForServer() {
    if (_waiting || !_online()) return;
    const s = window.NBDFirestoreSync;
    if (!s || typeof s.waitForPendingWrites !== 'function') return;
    _waiting = true;
    Promise.resolve().then(() => s.waitForPendingWrites())
      .then(() => { _hint = 0; })
      .catch(() => {})
      .then(() => { _waiting = false; return refresh(); });
  }

  async function refresh() {
    const [n] = await Promise.all([countPending(), _readPhotos()]);
    if (typeof n === 'number') {
      _count = n;
      if (n === 0 && _online()) _hint = 0;
    }
    render();
    if (_queued() > 0) _waitForServer();
    return n;
  }

  /**
   * Await a Firestore write the way a save handler should on a phone:
   * 'synced' when the server acknowledged it, 'queued' when the device is
   * offline or the ack has not come within opts.timeoutMs (the write is
   * already in the on-phone queue and will sync by itself). Rejects only if
   * the write is refused before it was reported queued; a refusal AFTER that
   * is told to the rep instead of vanishing.
   */
  function settle(writePromise, opts) {
    const ms = (opts && opts.timeoutMs) || SETTLE_MS;
    return new Promise((resolve, reject) => {
      let finished = false;
      let queued = false;
      const queue = () => {
        if (finished) return;
        finished = true; queued = true; _hint++;
        render();
        resolve('queued');
      };
      Promise.resolve(writePromise).then(() => {
        if (queued) _hint = Math.max(0, _hint - 1);
        if (!finished) { finished = true; resolve('synced'); }
        refresh();
      }, (err) => {
        if (queued) {
          _hint = Math.max(0, _hint - 1);
          try {
            if (typeof window.showToast === 'function') {
              window.showToast('A change saved on this phone was refused when it synced — ' + ((err && (err.code || err.message)) || 'error'), 'error');
            }
          } catch (_) {}
          refresh();
          return;
        }
        if (!finished) { finished = true; reject(err); }
      });
      if (!_online()) queue();
      else setTimeout(queue, ms);
    });
  }

  function toastText(message, type) {
    const msg = String(message == null ? '' : message);
    const t = String(type == null ? '' : type).toLowerCase();
    if (t && t !== 'success' && t !== 'ok') return msg;
    if (!/\bsaved\b/i.test(msg)) return msg;
    // Only a plain claim of success is rewritten — never a warning, a
    // partial, a local-only or a not-saved message.
    if (/\b(not|never|unsaved|failed|couldn|only|draft|screenshot|downloads?|pdf|restored|offline|phone)\b|n[’']t\b/i.test(msg)) return msg;
    if (!_online() || pending() > 0) return SAVED_ON_PHONE;
    return msg;
  }

  // Every page has its own window.showToast (ui.js, toast.js,
  // customer-tasks-ui.js, dashboard-ui-prefs-boot.js), several assigned
  // after this script runs. Wrap whichever is current — calls through
  // window.showToast and bare global showToast() both land here — and
  // re-check on every tick in case a later script replaced it.
  function _wrapToast() {
    const cur = window.showToast;
    if (typeof cur !== 'function' || cur.__nbdSyncWrapped) return;
    const wrapped = function (message, type) {
      try {
        if (message && typeof message === 'object') {
          if (message.message != null) {
            message = Object.assign({}, message, { message: toastText(message.message, message.type || type) });
          }
        } else {
          message = toastText(message, type);
        }
      } catch (_) { /* never block a toast */ }
      return cur.apply(this, [message].concat(Array.prototype.slice.call(arguments, 1)));
    };
    wrapped.__nbdSyncWrapped = true;
    wrapped.__nbdSyncInner = cur;
    window.showToast = wrapped;
  }

  // Store the app shell in the service worker for the next offline launch —
  // once per page, after sign-in, with signal. sw.js CACHE_APP_SHELL.
  function _askForShell() {
    if (_shellAsked || !_online() || !_uid()) return;
    if (typeof navigator === 'undefined' || !navigator.serviceWorker || !navigator.serviceWorker.ready) return;
    _shellAsked = true;
    navigator.serviceWorker.ready.then((reg) => {
      const w = reg && (reg.active || reg.waiting || reg.installing);
      if (w && typeof w.postMessage === 'function') w.postMessage({ type: 'CACHE_APP_SHELL' });
    }).catch(() => { _shellAsked = false; });
  }

  function _tick() {
    _wrapToast();
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    refresh();
    if (!_shellAsked) _askForShell();
  }

  window.NBDOfflineSync = {
    countPending,
    pending,
    refresh,
    settle,
    toastText,
    render,
    dbName,
    SAVED_ON_PHONE,
    _wrapToast,
  };

  _wrapToast();
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('DOMContentLoaded', _wrapToast);
    window.addEventListener('load', _wrapToast);
    window.addEventListener('online', () => { render(); refresh(); });
    window.addEventListener('offline', render);
    // A photo was held, sent or refused: recount now, not at the next poll.
    window.addEventListener('nbd:photo-queue', () => { _readPhotos().then(render); });
    window.addEventListener('nbd:stage-outbox', render);   // a stage move was kept, sent or dropped
    window.addEventListener('focus', render);   // not every browser fires online / offline on a bfcache restore
    window.addEventListener('resize', render);  // the strip's height follows the width
    try { if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener('change', render); } catch (_) {}
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
    }
    render();
    // First look shortly after boot (the queue a killed app left behind is
    // what Jo needs to see on reopening), then a light poll.
    setTimeout(_tick, 1500);
    setInterval(_tick, POLL_MS);
  }
})();
