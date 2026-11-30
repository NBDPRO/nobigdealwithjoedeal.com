/**
 * cloud-loader-logic.js — the pure half of the Daily Success cloud loader (2026-11-29; audit big upgrade 5, faster start-up).
 *
 * The tracker works fully on the device; the cloud (sign-in state through /pro/js/nbd-auth.js and the backup / sync in
 * ds-firebase-sync.js) is optional. Both pull in about 800 KB of Firebase that used to be downloaded and parsed on every launch,
 * even by someone who has never signed in. cloud-loader.js now loads them only when there is a signed-in session on this
 * device (or one appears later). This file holds the one decision; no DOM, no storage: tests/ds-cloud-loader-2026-11-29.test.js.
 *
 * A session is what Firebase Auth itself keeps between visits: a record keyed "firebase:authUser:<apiKey>:<app>" in IndexedDB
 * (firebaseLocalStorageDb / firebaseLocalStorage, the default) or in localStorage / sessionStorage (its fallbacks).
 * When the device cannot say (no IndexedDB listing, an error, too slow), the answer is LOAD: the cost of a wrong "no" is a
 * signed-in user who is not backed up, the cost of a wrong "yes" is only the download this change saves.
 */
(function (root) {
  'use strict';

  const DB_NAME = 'firebaseLocalStorageDb';
  const STORE = 'firebaseLocalStorage';
  const PREFIX = 'firebase:authUser:';

  /** Does any of these storage keys hold a Firebase Auth user? */
  function hasSessionKey(keys) {
    return (Array.isArray(keys) ? keys : []).some((k) => typeof k === 'string' && k.indexOf(PREFIX) === 0);
  }

  /**
   * Load the cloud modules now?
   * o.demo      the sample account is on (/pro/explore): always load, it brings its own stand-in SDK
   * o.webKeys   localStorage + sessionStorage keys (null when storage could not be read)
   * o.dbKnown   true when the IndexedDB listing answered; false = unknown
   * o.dbExists  the auth database is on the device
   * o.dbKeys    the keys in its store (null = could not be read)
   * -> { load: boolean, why: string }
   */
  function decide(o) {
    o = o || {};
    if (o.demo) return { load: true, why: 'demo' };
    if (hasSessionKey(o.webKeys)) return { load: true, why: 'session' };
    if (o.webKeys == null) return { load: true, why: 'unknown' };
    if (!o.dbKnown) return { load: true, why: 'unknown' };
    if (!o.dbExists) return { load: false, why: 'no-session' };
    if (o.dbKeys == null) return { load: true, why: 'unknown' };
    return hasSessionKey(o.dbKeys) ? { load: true, why: 'session' } : { load: false, why: 'no-session' };
  }

  const api = { DB_NAME, STORE, PREFIX, hasSessionKey, decide };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCloudLoaderLogic = api;
})(typeof window !== 'undefined' ? window : null);
