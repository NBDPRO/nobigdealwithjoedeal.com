/**
 * csv-import-server-dedup-2026-12-16.test.js: the CSV importer does what the
 * server's duplicate check says; the local check is only the offline fallback.
 *
 * Bug (bug sweep 2026-12-16, lead-intake-import INV-4). runImport asks the
 * server about the whole file (customer-match-client.js -> checkCustomerMatch,
 * rule in functions/customer-match-logic.js) and then ALSO ran the local
 * LeadDedup.findDuplicates on every row. The local check keys on the text
 * before the first comma, so:
 *   - "123 Main St, Lebanon, OH 45036" and "123 Main St, Mason, OH 45040" are
 *     the same key and score HIGH, although the server sees two different
 *     ZIPs and says "create". The row was skipped as a duplicate.
 *   - "123 Main St" (no town in the file) against "123 Main St, Mason, OH
 *     45040" is a different person at best a "maybe": the server says "review"
 *     (import it flagged, Find duplicates shows it). The local HIGH skipped it.
 * The importer maps ONE address column, so same-street collisions are common,
 * and the only trace was a count on the done screen. A real new customer was
 * dropped without a word.
 *
 * Now: a row the server answered is decided by the server (attach = skipped,
 * review = imported flagged, create = imported). The local check runs only
 * for a row the server did not answer (offline, App Check, an old deploy).
 *
 * Everything below runs the real files: data-import.js (driven through its
 * own upload -> mapping -> Import UI), lead-dedup.js, customer-match-client.js
 * and the real checkCustomerMatch handler over customer-match-logic.js. Only
 * Firestore and the HTTPS call are stubbed. Synthetic people only.
 *
 * Run: node tests/csv-import-server-dedup-2026-12-16.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const IMPORT_SRC = read('docs/pro/js/data-import.js');
const DEDUP_SRC = read('docs/pro/js/lead-dedup.js');
const CLIENT_SRC = read('docs/pro/js/customer-match-client.js');
const F = require('../functions/customer-match-fns');

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, why) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (why ? '\n      ' + why : '')); }
}
const settle = async (n) => { for (let i = 0; i < (n || 12); i++) await new Promise((r) => setImmediate(r)); };

// ── Minimal fake DOM (the same idiom as tests/unloaded-cache-gates.test.js) ──
function fakeEl(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(), id: '', style: {}, dataset: {},
    children: [], parentNode: null, removed: false, disabled: false, textContent: '',
    _q: Object.create(null), _h: Object.create(null), _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); this._q = Object.create(null); },
    addEventListener(t, f) { (this._h[t] = this._h[t] || []).push(f); },
    removeEventListener() {},
    fire(t, ev) { (this._h[t] || []).forEach((f) => f(Object.assign({ target: el, preventDefault() {}, stopPropagation() {} }, ev || {}))); },
    querySelector(sel) { return this._q[sel] || (this._q[sel] = fakeEl('q')); },
    querySelectorAll() { return []; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c) { c.parentNode = this; this.children.push(c); return c; },
    remove() { this.removed = true; },
    setAttribute(k, v) { this['attr:' + k] = String(v); },
    getAttribute(k) { return this['attr:' + k] == null ? null : this['attr:' + k]; },
    closest() { return null; },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  };
  return el;
}
function fakeDocument() {
  return {
    readyState: 'complete',
    body: fakeEl('body'), head: fakeEl('head'), documentElement: fakeEl('html'),
    getElementById() { return null; }, createElement(t) { return fakeEl(t); },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
  };
}

// The tenant's book. One customer: Alice, on 123 Main St in Mason (ZIP 45040).
const BOOK = [
  { id: 'a', firstName: 'Alice', lastName: 'Nguyen', phone: '5135550101', address: '123 Main St, Mason, OH 45040' },
];

// serverMode: 'real' = the real checkCustomerMatch handler behind the real
// client; 'down' = the callable fails (the client returns null);
// 'absent' = customer-match-client.js never loaded.
function loadImporter(serverMode) {
  const calls = { addDoc: [], toast: [], handler: 0 };
  const doc = fakeDocument();
  const win = {
    document: doc, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval() { return 0; }, clearInterval() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    navigator: {}, location: { hash: '', pathname: '/pro/dashboard.html', search: '' },
    Date, Math, JSON, Promise, Array, Object, String, Number, Error,
  };
  win.window = win; win.self = win; win.globalThis = win;
  const ctx = vm.createContext(win);
  vm.runInContext(DEDUP_SRC, ctx, { filename: 'lead-dedup.js' });
  if (serverMode !== 'absent') {
    win._functions = { name: 'functions' };
    win._httpsCallable = (_fns, name) => async (payload) => {
      if (name !== 'checkCustomerMatch') throw new Error('unexpected callable ' + name);
      if (serverMode === 'down') throw Object.assign(new Error('offline'), { code: 'unavailable' });
      calls.handler++;
      const deps = { db: {}, loadTenantLeads: async () => BOOK.map((l) => Object.assign({}, l)), recordDecision: async () => {} };
      const data = await F.handleCheckCustomerMatch({ auth: { uid: 'co-1', token: { companyId: 'co-1' } }, data: payload }, deps);
      return { data };
    };
    vm.runInContext(CLIENT_SRC, ctx, { filename: 'customer-match-client.js' });
  }
  vm.runInContext(IMPORT_SRC, ctx, { filename: 'data-import.js' });
  win._leads = BOOK.map((l) => Object.assign({}, l));
  win._leadsLoaded = true;
  win._user = { uid: 'owner-1' };
  win._userClaims = { companyId: 'co-1' };
  win.db = {};
  win.collection = (_db, name) => ({ name });
  win.serverTimestamp = () => 'ts';
  win.addDoc = async (_col, data) => { calls.addDoc.push(data); return { id: 'new-' + calls.addDoc.length }; };
  win.showToast = (m, t) => calls.toast.push({ m: String(m), t });
  win.loadLeads = async () => {};
  return { win, doc, calls };
}

// Walk the real UI: open -> pick file -> click Import. Returns the done screen.
async function importCsv(h, csv) {
  h.win.openLeadImport();
  const modal = h.doc.body.children[0];
  const body = modal.querySelector('#nbd-import-body');
  const input = body.querySelector('#nbd-import-file');
  input.files = [{ size: csv.length, text: async () => csv }];
  input.fire('change');
  await settle();
  body.querySelector('#nbd-import-go').fire('click');
  await settle(40);
  return body.innerHTML;
}
const names = (h) => h.calls.addDoc.map((d) => d.firstName);
const byName = (h, n) => h.calls.addDoc.find((d) => d.firstName === n);
const skippedOn = (html) => { const m = /Skipped as duplicates<\/span>\s*<strong[^>]*>(\d+)</.exec(html); return m ? Number(m[1]) : 0; };

const HEAD = 'First Name,Last Name,Phone,Address\n';
const ROW = {
  bob:   'Bob,Ortiz,513-555-0222,"123 Main St, Lebanon, OH 45036"\n',  // same number + street, other town and ZIP
  dan:   'Dan,Perez,513-555-0444,"123 Main St"\n',                      // same number + street, no town in the file
  carol: 'Carol,Ruiz,513-555-0333,"9 Elm Ct, Mason, OH 45040"\n',       // a new street
  alice: 'Alice,Nguyen,513-555-0101,"123 Main St, Mason, OH 45040"\n',  // the customer already in the book
};

(async () => {

console.log('SERVER ANSWERED: the server decides each row');
{
  const h = loadImporter('real');
  const html = await importCsv(h, HEAD + ROW.bob + ROW.dan + ROW.carol + ROW.alice + ROW.carol);
  ok('control: the real checkCustomerMatch handler was asked (one call for the whole file)', h.calls.handler === 1, 'handler calls: ' + h.calls.handler);
  ok('same house number + street in a different town and ZIP is a different customer: imported',
    names(h).indexOf('Bob') !== -1, 'imported: ' + names(h).join(', '));
  ok('same street with no town in the file is a "maybe": imported, not dropped',
    names(h).indexOf('Dan') !== -1, 'imported: ' + names(h).join(', '));
  const dan = byName(h, 'Dan');
  ok('...and flagged for review (dupReview pending, pointing at the customer it resembles)',
    !!dan && !!dan.dupReview && dan.dupReview.status === 'pending' && dan.dupReview.source === 'csv-import'
      && JSON.stringify(dan.dupReview.candidateIds) === '["a"]', dan && JSON.stringify(dan.dupReview));
  ok('a different-ZIP row is a plain create: no review flag', !!byName(h, 'Bob') && !byName(h, 'Bob').dupReview);
  ok('a new street is imported', names(h).indexOf('Carol') !== -1);
  ok('the same person already in the book (server: attach) is still skipped',
    names(h).filter((n) => n === 'Alice').length === 0, 'imported: ' + names(h).join(', '));
  ok('a customer listed twice in one file is imported once (the server saw the first row)',
    names(h).filter((n) => n === 'Carol').length === 1, 'imported: ' + names(h).join(', '));
  ok('exactly Bob, Dan and Carol landed', names(h).join() === 'Bob,Dan,Carol', 'imported: ' + names(h).join(', '));
  ok('the done screen counts the two true duplicates (Alice, and Carol the second time)', skippedOn(html) === 2, 'skipped count: ' + skippedOn(html));
}

console.log('SERVER NOT ANSWERED: the local check still skips a plain duplicate');
for (const mode of ['down', 'absent']) {
  const h = loadImporter(mode);
  const html = await importCsv(h, HEAD + ROW.carol + ROW.alice + ROW.carol);
  const label = mode === 'down' ? 'callable fails' : 'client not loaded';
  ok('(' + label + ') the same person already in the book is skipped by the local check',
    names(h).indexOf('Alice') === -1, 'imported: ' + names(h).join(', '));
  ok('(' + label + ') a customer listed twice in one file is imported once',
    names(h).filter((n) => n === 'Carol').length === 1, 'imported: ' + names(h).join(', '));
  ok('(' + label + ') the new customer is imported and the two duplicates are counted',
    names(h).join() === 'Carol' && skippedOn(html) === 2, 'imported: ' + names(h).join(', ') + '; skipped: ' + skippedOn(html));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error('HARNESS ERROR:', e && e.stack || e); process.exit(1); });
