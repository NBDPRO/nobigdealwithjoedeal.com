/**
 * cloud-loader.js — loads the optional cloud half of Daily Success only when it can do something (2026-11-29; audit big upgrade 5).
 * Rules: cloud-loader-logic.js.
 *
 * Before: index.html loaded js/auth-init.js (NBDAuth through /pro/js/nbd-auth.js) and ds-firebase-sync.js as module tags on
 * every launch, about 800 KB of Firebase parsed even by someone who has never signed in. Now, with a Firebase Auth session on
 * this device (or the sample account), they are imported here in the same order as before: auth-init first, the sync after the
 * page's other scripts have run. With no session, the page says "signed out" itself, as the sync used to, so the menu shows
 * "Sign in to back up and sync" and the sync chip shows this-device-only; nothing is downloaded. The session is checked again
 * each time the page comes back to the front, so signing in from another tab loads the sync without a reload.
 *
 * Classic deferred script (a dynamic import works from one); never edits the sync files themselves.
 */
(function () {
  'use strict';
  if (window.NBDCloudLoader) return;
  const L = window.NBDCloudLoaderLogic;
  const CHECK_MS = 1500;   // an IndexedDB that has not answered by then counts as "cannot say", which loads

  let state = 'checking';  // 'checking' | 'loading' | 'loaded' | 'skipped' | 'failed'
  const waiting = [];
  const domReady = () => new Promise((res) => { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', res, { once: true }); else res(); });
  const fire = (name, detail) => { try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch (_) { /* old browser */ } };

  function webKeys() {
    try {
      const out = [];
      [window.localStorage, window.sessionStorage].forEach((s) => { for (let i = 0; i < s.length; i++) out.push(s.key(i)); });
      return out;
    } catch (_) { return null; }
  }

  /** -> { dbKnown, dbExists, dbKeys } without ever creating the auth database (Firebase owns it). */
  function readDb() {
    return new Promise((resolve) => {
      let done = false;
      const end = (v) => { if (!done) { done = true; resolve(v); } };
      setTimeout(() => end({ dbKnown: false }), CHECK_MS);
      try {
        const idb = window.indexedDB;
        if (!idb || typeof idb.databases !== 'function') { end({ dbKnown: false }); return; }
        idb.databases().then((list) => {
          const there = (list || []).some((d) => d && d.name === L.DB_NAME);
          if (!there) { end({ dbKnown: true, dbExists: false }); return; }
          const req = idb.open(L.DB_NAME);
          // The listing said it exists, so this never runs; if it does, the database is new: abort rather than create it.
          req.onupgradeneeded = () => { try { req.transaction.abort(); } catch (_) { /* aborted */ } };
          req.onerror = () => end({ dbKnown: true, dbExists: true, dbKeys: null });
          req.onblocked = () => end({ dbKnown: true, dbExists: true, dbKeys: null });
          req.onsuccess = () => {
            const db = req.result;
            try {
              if (!db.objectStoreNames.contains(L.STORE)) { db.close(); end({ dbKnown: true, dbExists: true, dbKeys: [] }); return; }
              const keys = db.transaction(L.STORE, 'readonly').objectStore(L.STORE).getAllKeys();
              keys.onsuccess = () => { db.close(); end({ dbKnown: true, dbExists: true, dbKeys: (keys.result || []).map(String) }); };
              keys.onerror = () => { db.close(); end({ dbKnown: true, dbExists: true, dbKeys: null }); };
            } catch (_) { try { db.close(); } catch (e) { /* closed */ } end({ dbKnown: true, dbExists: true, dbKeys: null }); }
          };
        }, () => end({ dbKnown: false }));
      } catch (_) { end({ dbKnown: false }); }
    });
  }

  async function check() {
    const demo = !!(window.__NBD_DEMO__ && window.__NBD_DEMO__.active);
    const web = webKeys();
    if (!L) return { load: true, why: 'no-rules' };
    const quick = L.decide({ demo, webKeys: web, dbKnown: true, dbExists: false });
    if (quick.load) return quick;
    return L.decide(Object.assign({ demo, webKeys: web }, await readDb()));
  }

  async function load(why) {
    if (state === 'loading' || state === 'loaded') return;
    state = 'loading';
    fire('nbd-ds-cloud', { state, why });
    try {
      await import('/pro/daily-success/js/auth-init.js');   // literal paths, so the repo's script-graph scans (App Check) follow them
      await domReady();   // the sync's events reach listeners that the page's deferred scripts add
      await import('/pro/daily-success/ds-firebase-sync.js?v=19');
      state = 'loaded';
    } catch (e) {
      state = 'failed';
      try { if (window.NBDErrLog && typeof window.NBDErrLog.note === 'function') window.NBDErrLog.note('Cloud sync load', e); } catch (_) { /* best-effort */ }
    }
    fire('nbd-ds-cloud', { state, why });
    while (waiting.length) { const cb = waiting.shift(); try { cb(state); } catch (_) { /* one listener */ } }
  }

  async function skip() {
    state = 'skipped';
    await domReady();
    if (state !== 'skipped') return;   // a session turned up meanwhile
    // What ds-firebase-sync.js says when nobody is signed in, so the menu, the sync chip and the photo gate read the same.
    if (!window.NBDDsAuth) window.NBDDsAuth = { uid: () => null };
    fire('nbd-ds-account');
    fire('nbd-ds-sync', { cloud: 'idle', signedIn: false });
    fire('nbd-ds-cloud', { state, why: 'no-session' });
  }

  async function run() {
    let r;
    try { r = await check(); } catch (_) { r = { load: true, why: 'unknown' }; }
    if (r.load) load(r.why); else skip();
  }

  // Signed in from another tab or the login page in this one: look again when the page comes back.
  const again = () => { if (state === 'skipped' && document.visibilityState !== 'hidden') run(); };
  document.addEventListener('visibilitychange', again);
  window.addEventListener('pageshow', again);

  /** Run cb once the cloud modules are in (state 'loaded' or 'failed'); never runs while there is no session. */
  function whenLoaded(cb) {
    if (state === 'loaded' || state === 'failed') { try { cb(state); } catch (_) { /* one listener */ } } else waiting.push(cb);
  }

  window.NBDCloudLoader = { state: () => state, whenLoaded, recheck: again };
  run();
})();
