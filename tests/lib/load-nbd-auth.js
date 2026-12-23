/**
 * tests/lib/load-nbd-auth.js - the REAL docs/pro/js/nbd-auth.js, run in a vm.
 *
 * nbd-auth.js is an ES module (it imports the Firebase SDK from /assets/vendor/...), so a suite
 * that wants its code runs it as a classic script: every `import { a, b } from "..."` line becomes
 * `const { a, b } = __sdk` over a stub whose every function is inert, and `export const NBDAuth`
 * becomes a plain const that is handed back. Nothing is signed in and nothing reaches a network;
 * a suite sets win._userClaims / win._user itself and calls the methods it is about
 * (canChangePlan, showUpgradeWall, ...). Same idea as loadAuth() in
 * tests/offline-safety-2026-10-04.test.js, which carries a fuller SDK double for init().
 *
 *   const { NBDAuth, win } = loadNbdAuth();
 *   win._userClaims = { role: 'sales_rep', companyId: 'co1' };
 *   NBDAuth.canChangePlan();           // false
 *   win.document = myDocumentStub;     // showUpgradeWall writes into whatever document the suite gives it
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'pro', 'js', 'nbd-auth.js'), 'utf8').replace(/\r\n/g, '\n');

function loadNbdAuth() {
  const sdk = new Proxy({}, { get: () => () => ({}) });
  const code = SRC
    .replace(/^import \{([^}]*)\} from "[^"]+";$/gm, (_m, names) => 'const {' + names + '} = __sdk;')
    .replace(/^export const NBDAuth/m, 'const NBDAuth') + '\n;window.__NBDAuthForTest = NBDAuth;';
  const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] || null, get length() { return m.size; } }; };
  const win = {
    location: { search: '', replace() {}, href: '' },
    __NBD_APP_CHECK_KEY: '',
    __nbdLoadErrors: [],
    addEventListener() {},
  };
  win.window = win;
  const ctx = vm.createContext(Object.assign(win, {
    __sdk: sdk,
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130', platform: 'Win32', maxTouchPoints: 0 },
    localStorage: store(),
    sessionStorage: store(),
    indexedDB: {},
    document: { createElement: () => ({}), head: { appendChild() {} }, documentElement: { style: {} }, addEventListener() {}, getElementById: () => null },
    console: { log() {}, warn() {}, error() {}, info() {} },
    setTimeout, clearTimeout, Promise, Date, Math, JSON, Object, Array, String, Number, Set, Map, Error, RegExp,
  }));
  vm.runInContext(code, ctx, { filename: 'nbd-auth.js' });
  return { NBDAuth: win.__NBDAuthForTest, win };
}

module.exports = { loadNbdAuth };
