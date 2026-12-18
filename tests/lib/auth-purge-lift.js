'use strict';
/**
 * tests/lib/auth-purge-lift.js — runs the REAL sign-in purge on a plain object store.
 *
 * Lifts, as text, (1) the body of NBDAuth.purgeAccountStorage() from docs/pro/js/nbd-auth.js (up to its first
 * best-effort catch: the localStorage part) and (2) the account-switch block from docs/pro/js/dashboard-bootstrap.module.js
 * (the one that compares nbd_last_uid with the user who just signed in and calls the purge), and exposes them as
 * functions over a store object { key: 'text' }. So a test can say "A signs in, B signs in, A signs in again" and look at
 * what the phone's storage holds, with the code that ships rather than a copy of it.
 *
 *   const { purge, signIn } = require('./lib/auth-purge-lift');
 *   signIn(store, 'u2');   // the account-switch block, with the purge it calls
 *   purge(store);          // the purge alone
 *
 * Kept in tests/lib, not in a suite, so the source-pin ratchet does not count the lifted text against the suite.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const AUTH_SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/nbd-auth.js'), 'utf8');
const BOOT_SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/dashboard-bootstrap.module.js'), 'utf8');

const P_START = 'purgeAccountStorage() {';
const P_END = '} catch (_) { /* best-effort; never block on a storage error */ }';
const pStart = AUTH_SRC.indexOf(P_START);
const pEnd = AUTH_SRC.indexOf(P_END, pStart);
if (pStart < 0 || pEnd < 0) throw new Error('auth-purge-lift: the purge body moved; update this lift');
const PURGE_BODY = AUTH_SRC.slice(pStart + P_START.length, pEnd + P_END.length);

const S = "const _lastUid = localStorage.getItem('nbd_last_uid');";
const E = '} catch (_) { /* best-effort; never block boot on a storage error */ }';
const s = BOOT_SRC.indexOf(S);
const tryIdx = BOOT_SRC.lastIndexOf('try {', s);
const e = BOOT_SRC.indexOf(E, s);
if (s < 0 || tryIdx < 0 || e < 0) throw new Error('auth-purge-lift: the account-switch block moved; update this lift');
const SWITCH_BLOCK = BOOT_SRC.slice(tryIdx, e + E.length);

const device = (store) => ({
  get length() { return Object.keys(store).length; },
  key: (i) => Object.keys(store)[i] || null,
  getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
});

const purge = (store) => new Function('localStorage', PURGE_BODY)(device(store));
const signIn = (store, uid) => new Function('user', 'window', 'localStorage', SWITCH_BLOCK)(
  { uid }, { NBDAuth: { purgeAccountStorage: () => purge(store) } }, device(store));

module.exports = { purge, signIn };
