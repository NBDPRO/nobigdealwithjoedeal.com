#!/usr/bin/env node
/**
 * tests/estimate-send-messages-2026-12-10.test.js — when a send is refused or a
 * link cannot be made, the app says what went wrong, in plain words.
 *
 * Reported live (2026-12-10): "have issues sending an estimate I just created".
 * Behind it, refusals that said nothing useful:
 *   SP-12   the refusal under Save / Send for Signature was a 10px line the
 *           "Estimate saved" toast covered, and a refused Sign Now showed no toast
 *   SP-11   every link failure read "Could not create the accept link — try again"
 *   SPV-04  a deal that did not save, or a page that did not upload, still
 *           reached "Link ready", and the homeowner got a link that would not open
 *   SP-08, V-03, V-4  an Ohio insurance job whose address has no state was called a
 *           "Kentucky insurance job"; the server judges by the address saved on the
 *           customer while the builder judged by the typed one
 *   SPV-03  Send to homeowner / Sign on this phone, refused because the estimate is
 *           out for signature, answered about "Save again"
 *   SPV-07  Email on a Close Board deal with no customer said "Platform email failed"
 *
 * Behaviour: the real estimate-v2-ui.js and estimate-customer-link.js run on the
 * real engines in a vm (the harness of tests/estimate-customer-link-flow-2026-12-10.test.js),
 * and the real close-board.js runs in a vm with stubbed Firebase modules (the harness of
 * tests/failopen-destructive-false-success-2026-09-18.test.js). The signature request is
 * answered by the REAL Kentucky classifier the server uses (functions/ky-insurance-law.js),
 * on the customer record as the fake Firestore holds it at that moment.
 * Every name, number and address here is invented.
 *
 * Run: node tests/estimate-send-messages-2026-12-10.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const kit = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const ServerKy = require(path.join(ROOT, 'functions', 'ky-insurance-law.js'));
let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else {
    console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500) : ''));
    failed++; fails.push(label);
  }
}
async function section(title, fn) {
  console.log('\n' + title);
  try { await fn(); } catch (e) { ok(title + ' — ran', false, e && e.stack); }
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const flush = async (n) => { for (let i = 0; i < (n || 20); i++) await tick(); };
const ts = (ms) => ({ toMillis: () => ms });

// The words (design section 8.4).
const DEAL_NOT_SAVED = 'The deal could not be saved, so no link was made. Check your connection and try again.';
const PAGE_NOT_UPLOADED = 'The estimate page did not upload, so no link was made. Check your connection and try again.';
const NO_CONNECTION = 'No connection, so the link was not made. Try again when you have signal.';
const KY_UNKNOWN_TYPED = 'We cannot tell which state this job is in, so e-mail signing is off. Add the city, state and ZIP to the address.';
const KY_NOT_LOADED = 'The signing rules did not load. Reload the page and try again.';
const KY_NOTE = 'Kentucky insurance job: sign on this phone or with the generated contract — both carry the KRS 367.624 notices and the cancellation form. E-mail e-signature is off for this job.';
const KY_SIGN_MSG = 'Kentucky insurance job: e-mail e-signature does not include the KRS 367.624 notices. Use "Sign on this phone" or "Generate contract" — both carry the notices and the cancellation form.';
const OUT_HOMEOWNER = 'This estimate is out for signature, so a homeowner link cannot be made for it. Use Send for Signature to send the signing request again.';
const OUT_PHONE = 'This estimate is out for signature, so it cannot be signed here. Use Send for Signature to send the signing request again.';
const SAVE_AGAIN_OUT = 'This estimate is out for signature, so Save again won\'t change it: the homeowner is signing the version you sent. Tap Send for Signature to send this version, or Save as copy to keep it separate.';
const NO_CUSTOMER_EMAIL = 'This deal has no customer, so it cannot be sent from the app. Opening your mail app.';
const savedText = (name) => 'The address saved on ' + name + '\'s record has no state or ZIP, so e-mail signing is off. Fix the address on the customer, then try again.';

// ═══════════════════════════════════════════════════════════════════
// A. the builder: the real estimate-v2-ui.js and the real link module in a vm
// ═══════════════════════════════════════════════════════════════════
const LINK_FILE = 'docs/pro/js/estimate-customer-link.js';
const CODE = 'RFG SYN';
const FILES = [
  'docs/pro/js/estimate-config.js', 'docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js',
  'docs/pro/js/product-data.js', 'docs/pro/js/roofivent-catalog.js', 'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js', 'docs/pro/js/estimate-catalog-xactimate.js', 'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/care-plan-discount.js', 'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/estimate-finalization.js',
];
const SRC = {};
FILES.concat(['docs/pro/js/estimate-v2-ui.js', LINK_FILE]).forEach((f) => { SRC[f] = read(f); });

function makeSandbox() {
  const byId = {};
  function el(tag) {
    const classes = new Set();
    const node = {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '',
      style: {}, dataset: {}, disabled: false, hidden: false, firstChild: null, checked: false, parentNode: null, options: [],
      _kids: [], _on: {}, _scrolled: 0,
      classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }, toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; if (ch) { ch.parentNode = node; node._kids.push(ch); } return ch; },
      setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
      addEventListener(t, fn) { (node._on[t] = node._on[t] || []).push(fn); }, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, insertBefore(n) { return n; },
      focus() {}, setSelectionRange() {}, after() {}, contains() { return true; }, click() {}, scrollIntoView(o) { node._scrolled++; node._scrollOpts = o; },
      remove() { if (node.id && byId[node.id] === node) delete byId[node.id]; if (node.parentNode) node.parentNode._kids = node.parentNode._kids.filter((k) => k !== node); },
    };
    return node;
  }
  const document = { head: el('head'), body: el('body'), createElement: el, activeElement: null,
    getElementById(id) { if (id === 'estV2Modal') return byId[id] || null; if (!byId[id]) { byId[id] = el('div'); byId[id].id = id; } return byId[id]; },
    querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  const store = {};
  const mkStore = (s) => ({ getItem(k) { return Object.prototype.hasOwnProperty.call(s, k) ? s[k] : null; }, setItem(k, v) { s[k] = String(v); }, removeItem(k) { delete s[k]; } });
  const localStorage = mkStore(store);
  const sessionStorage = mkStore({});
  const location = { origin: 'https://example.test', pathname: '/pro/dashboard.html', search: '', hash: '', href: 'https://example.test/pro/dashboard.html' };
  const logs = [];
  const win = { localStorage, sessionStorage, document, location, innerWidth: 390 };
  win.window = win;
  win.matchMedia = () => ({ matches: false });
  const rec = (...a) => { logs.push(a.map((x) => (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch (_) { return String(x); } })())).join(' ')); };
  const sandbox = { window: win, document, localStorage, sessionStorage, location, navigator: { userAgent: 'node' },
    console: { log: rec, warn: rec, error: rec, info: rec, debug: rec },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: (s) => String(s) }, URLSearchParams, Event: function (t) { this.type = t; } };
  vm.createContext(sandbox);
  return { win, sandbox, store, byId, document, logs };
}

// The customers this page has loaded.
const LEADS = [
  { id: 'L1', firstName: 'Devon', lastName: 'Price', address: '1 Elm St, Dayton, OH 45402', email: 'devon@example.test', phone: '(513) 555-0101' },
  { id: 'L2', firstName: 'Glen', lastName: 'Hartley', address: '2 Oak St, Dayton, OH 45402', email: '', phone: '513-555-0102' },
  // saved address with no state or ZIP
  { id: 'LN', firstName: 'Nora', lastName: 'Nostate', address: '8 Birch Rd', email: 'nora@example.test', phone: '513-555-0111' },
  // saved address with no state in it, but the state and ZIP kept in their own fields
  { id: 'LS', firstName: 'Sol', lastName: 'Split', address: '9 Cedar Ln', state: 'OH', zip: '45040', email: 'sol@example.test', phone: '513-555-0113' },
  // no address at all
  { id: 'LB', firstName: 'Bo', lastName: 'Blank', email: 'bo@example.test', phone: '513-555-0112' },
  { id: 'K1', firstName: 'Kara', lastName: 'Bluegrass', address: '12 Derby Ln, Covington, KY 41011', email: 'kara@example.test', phone: '859-555-0140' },
];

function boot(opts) {
  opts = opts || {};
  const env = makeSandbox();
  const W = env.win;
  FILES.forEach((f) => vm.runInContext(SRC[f], env.sandbox, { filename: path.basename(f) }));
  env.sandbox.EstimateBuilderV2 = W.EstimateBuilderV2;
  vm.runInContext(SRC[LINK_FILE], env.sandbox, { filename: 'estimate-customer-link.js' });
  vm.runInContext(SRC['docs/pro/js/estimate-v2-ui.js'], env.sandbox, { filename: 'estimate-v2-ui.js' });
  const calls = [];
  const cards = [];
  const answers = [];
  const L = W.NBDEstimateCustomerLink;
  L.ask = (o) => {
    cards.push(o);
    const a = answers.shift();
    const v = typeof a === 'function' ? a(o) : (a === undefined ? (o && o.escId !== undefined ? o.escId : null) : a);
    return Promise.resolve(v);
  };
  const fsStore = {};
  LEADS.forEach((l) => { const d = Object.assign({}, l); delete d.id; fsStore['leads/' + l.id] = d; });
  W.db = {};
  W._user = { uid: 'u1' };
  W.doc = (_db, ...segs) => ({ path: segs.join('/') });
  W.getDoc = async (ref) => {
    await tick(1);
    const d = fsStore[ref.path];
    return { exists: () => !!d, data: () => (/^leads\//.test(ref.path) ? JSON.parse(JSON.stringify(d || {})) : Object.assign({}, d)), id: ref.path.split('/').pop() };
  };
  W.setDoc = async (ref, data) => { fsStore[ref.path] = JSON.parse(JSON.stringify(data)); };
  W.deleteDoc = async (ref) => { delete fsStore[ref.path]; };
  W.serverTimestamp = () => 'ts';
  W.arrayUnion = (...v) => ({ __union: v });
  W.updateDoc = async (ref, data) => {
    calls.push(['updateDoc', ref.path, JSON.parse(JSON.stringify(data))]);
    await tick(1);
    const d = fsStore[ref.path] = fsStore[ref.path] || {};
    Object.keys(data).forEach((k) => {
      const v = data[k];
      if (v && v.__union) d[k] = (Array.isArray(d[k]) ? d[k] : []).concat(v.__union.filter((x) => (d[k] || []).indexOf(x) === -1));
      else d[k] = v;
    });
  };
  W.showToast = (m, t) => { calls.push(['toast', m, t]); };
  W.nbdConfirm = async (m) => { calls.push(['confirm', m]); return true; };
  W.open = () => { calls.push(['tab']); return { closed: false, location: {}, close() { calls.push(['tab-closed']); } }; };
  W._estimates = [];
  W._leads = LEADS.map((l) => Object.assign({}, l));
  W._archivedLeads = [];
  let clock = 1000;
  W._saveEstimate = async (payload) => {
    const editId = W._editingEstimateId || null;
    clock += 10;
    await Promise.resolve();
    const data = JSON.parse(JSON.stringify(payload));
    if (editId) {
      calls.push(['save', { kind: 'update', id: editId, leadId: data.leadId }]);
      if (fsStore['estimates/' + editId]) Object.assign(fsStore['estimates/' + editId], data, { updatedAt: ts(clock) });
      W._editingEstimateId = null;
      return editId;
    }
    const id = 'est_' + (Object.keys(fsStore).filter((k) => /^estimates\//.test(k)).length + 1);
    calls.push(['save', { kind: 'create', id, leadId: data.leadId }]);
    fsStore['estimates/' + id] = Object.assign({ id, userId: W._user.uid }, data, { createdAt: ts(clock), updatedAt: ts(clock) });
    W._estimates.push(fsStore['estimates/' + id]);
    return id;
  };
  W._functions = {};
  // The server: the customer's email must be on record, and the Kentucky test
  // (the server's own classifier) judges by the customer record AS IT IS NOW.
  W._httpsCallable = (_f, name) => async (arg) => {
    const est = fsStore['estimates/' + (arg && arg.estimateId)] || {};
    const lead = fsStore['leads/' + est.leadId] || null;
    const fail = (code, msg) => { const e = new Error(msg); e.code = code; return e; };
    const onRecord = (e) => !!lead && [lead.email].concat(lead.altEmails || []).some((x) => typeof x === 'string' && x.trim().toLowerCase() === String(e).trim().toLowerCase());
    const bad = ((arg && arg.signers) || []).filter((s) => s && s.email && !onRecord(s.email));
    const j = lead ? ServerKy.classifyLead(lead, est) : null;
    const refused = bad.length > 0 || !j || j.kyInsurance === true;
    calls.push(['callable', name, JSON.parse(JSON.stringify(arg)), { refused, kentucky: !!(j && j.kyInsurance) }]);
    if (!j || j.kyInsurance === true) throw fail('failed-precondition', 'Kentucky insurance job: e-mail e-signature does not include the KRS 367.624 notices.');
    if (bad.length) throw fail('failed-precondition', 'That email isn\'t on this customer\'s record.');
    return { data: { ok: true, emailed: arg.sendEmail !== false, link: 'https://example.test/pro/esign.html?t=LINK' } };
  };
  W.CloseBoard = opts.closeBoard || {
    createFromEstimate: (est, lead) => { calls.push(['deal', est.id, lead && lead.id]); return { id: 'deal_' + est.id }; },
    getAcceptLink: async (deal) => 'https://example.test/deal/' + deal.id,
    markShared: () => {},
  };
  env.document.getElementById('v2shareBox').hidden = true;
  env.document.getElementById('v2saveCopyBtn').hidden = true;
  const V2 = W.EstimateV2UI;
  const modal = () => env.document.getElementById('estV2Modal');
  return {
    env, W, V2, L, T: V2._test, calls, cards, answers, fs: fsStore,
    st: () => V2.getState(),
    el: (id) => env.document.getElementById(id),
    of: (kind) => calls.filter((c) => c[0] === kind),
    saves: () => calls.filter((c) => c[0] === 'save').map((c) => c[1]),
    writes: () => calls.filter((c) => c[0] === 'updateDoc' && /^leads\//.test(c[1])),
    toasts: () => calls.filter((c) => c[0] === 'toast').map((c) => c[1]),
    toastsOf: (text) => calls.filter((c) => c[0] === 'toast' && c[1] === text),
    price: (sqft) => { const s = V2.getState(); s.jobMode = 'cash'; s.measurements.rawSqft = sqft || 2000; if (!s.scope.some((x) => x.code === CODE)) V2.addToScope(CODE); },
    // An insurance job (the builder's default kind), priced.
    insure: (sqft) => { const s = V2.getState(); s.jobMode = 'insurance'; s.claim.carrier = 'Sample Mutual'; s.claim.number = 'CLM-0001'; s.measurements.rawSqft = sqft || 2000; if (!s.scope.some((x) => x.code === CODE)) V2.addToScope(CODE); },
    typeIn: (c) => Object.keys(c).forEach((k) => {
      const input = { dataset: { customer: k }, value: c[k], tagName: 'INPUT' };
      (modal()._on.input || []).forEach((fn) => fn({ type: 'input', target: input, isTrusted: true }));
    }),
    html: () => (modal() || {}).innerHTML || '',
  };
}
const open = (B, o) => { B.W.openEstimateV2Builder(o); return tick(15); };

// ═══════════════════════════════════════════════════════════════════
// B. close-board.js in a vm, with the Firebase modules stubbed
// ═══════════════════════════════════════════════════════════════════
const CB_RAW = read('docs/pro/js/close-board.js');
const CB_SRC = CB_RAW.replace(/\bimport\(/g, '__testImport(');
const FIRESTORE_URL = '/assets/vendor/firebase/10.12.2/firebase-firestore.js';
const FUNCTIONS_URL = '/assets/vendor/firebase/10.12.2/firebase-functions.js';
const STORAGE_URL = '/assets/vendor/firebase/10.12.2/firebase-storage.js';
const QUIET = { log() {}, warn() {}, error() {} };

function fullDeal(over) {
  const tier = (p) => ({ label: 'T', price: p, lineItems: [], description: 'd' });
  return Object.assign({
    id: 'd1', status: 'draft', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z', customerName: 'Pat Homeowner', customerEmail: 'pat@example.test',
    customerPhone: '5135550100', address: '1 Main St, Dayton, OH 45402', leadId: 'L1', userId: 'u1',
    tiers: { good: tier(9000), better: tier(11000), best: tier(15000) },
    selectedProducts: [], warranty: 'Lifetime Workmanship Warranty', insuranceClaim: false,
    repName: 'Rep', repPhone: '', repEmail: '', notes: '', viewCount: 0,
  }, over || {});
}
function snapOf(docs) {
  const list = (docs || []).map((d) => JSON.parse(JSON.stringify(d)));
  return { empty: list.length === 0, size: list.length, metadata: { fromCache: false, hasPendingWrites: false }, forEach(cb) { list.forEach((d) => cb({ id: d.id, data: () => d })); } };
}
function loadCB(opts) {
  opts = opts || {};
  const LS = { 'nbd_deal_rooms:u1': JSON.stringify(opts.deals || []) };
  const calls = { toasts: [], emails: [], callables: [], uploads: [], writes: [] };
  const makeEl = () => ({
    _html: '', get innerHTML() { return this._html; }, set innerHTML(v) { this._html = String(v); },
    textContent: '', style: {}, dataset: {}, onclick: null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
  });
  const els = {};
  const FNS = { name: 'functions-instance' };
  const firestore = {
    doc: (db, col, id) => ({ path: col + '/' + id }),
    setDoc: async (ref, data) => { calls.writes.push(ref.path); if (opts.syncThrows) throw Object.assign(new Error('sync failed'), { code: 'unavailable' }); },
    updateDoc: async (ref, data) => { calls.writes.push(ref.path); if (opts.syncThrows) throw Object.assign(new Error('sync failed'), { code: 'unavailable' }); },
    deleteDoc: () => Promise.resolve(),
    getDocs: () => Promise.resolve(snapOf((opts.deals || []).filter((d) => d.userId === 'u1'))),
    query: () => ({}), collection: () => ({}), where: () => ({}),
  };
  const storage = {
    ref: (st, p) => ({ path: p }),
    uploadString: async (r) => { calls.uploads.push(r.path); if (opts.uploadThrows) throw Object.assign(new Error('network'), { code: 'storage/retry-limit-exceeded' }); },
    getDownloadURL: async (r) => 'https://storage.example.test/' + r.path,
  };
  const mintCallable = (fns, name) => async (payload) => {
    calls.callables.push(name);
    if (opts.mintError) throw Object.assign(new Error(opts.mintError.message || 'raw server text'), { code: opts.mintError.code });
    return { data: { acceptUrl: 'https://nobigdealwithjoedeal.com/deal/tok_' + payload.dealId, a2pApproved: true } };
  };
  const sandbox = {
    console: QUIET, JSON, Math, Date, Number, String, Array, Object, RegExp, Boolean, Error, Promise, Set, Map,
    isNaN, parseFloat, parseInt, encodeURIComponent,
    setTimeout: () => 0, clearTimeout: () => {},
    localStorage: { getItem: (k) => (k in LS ? LS[k] : null), setItem: (k, v) => { LS[k] = String(v); }, removeItem: (k) => { delete LS[k]; } },
    document: { getElementById: (id) => (els[id] = els[id] || makeEl()), createElement: makeEl, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
    navigator: {},
    __testImport: async (spec) => {
      if (spec === FIRESTORE_URL) return firestore;
      if (spec === STORAGE_URL) return storage;
      if (spec === FUNCTIONS_URL) return { getFunctions: () => FNS, httpsCallable: mintCallable };
      if (spec === './nbd-emulator-connect.js') return { connectEmulatorsIfLocal: async () => {} };
      throw new Error('unexpected import in test: ' + spec);
    },
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.showToast = (m, k) => calls.toasts.push({ m: String(m), k });
  sandbox.open = () => null;
  sandbox._db = { name: 'db' };
  if (!opts.noStorage) sandbox._storage = { name: 'storage' };
  sandbox._user = { uid: 'u1', email: 'rep@example.test' };
  sandbox._userClaims = { companyId: 'c1' };
  sandbox._functions = FNS; sandbox._httpsCallable = mintCallable;
  sandbox.NBDComms = { sendEmail: async (o) => { calls.emails.push(o); return { success: true, mode: o.forceHandoff ? 'mailto' : 'platform' }; }, sendSMS: async () => ({ success: true }) };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(CB_SRC, ctx, { filename: 'close-board.js' });
  const CB = sandbox.CloseBoard;
  CB.init();
  return { CB, calls, deal: (id) => CB.getDeals().find((d) => d.id === id), toastTexts: () => calls.toasts.map((t) => t.m) };
}

async function main() {
  await section('0. the harness: the real builder, the real module and the real close-board', async () => {
    const B = boot();
    ok('the builder and the module loaded', !!(B.V2 && B.T && B.L));
    const t = loadCB({ deals: [fullDeal()] });
    await flush();
    ok('close-board.js loaded and holds the seeded deal', !!t.deal('d1') && typeof t.CB.getAcceptLink === 'function');
    ok('the server\'s classifier is the one under test', typeof ServerKy.classifyLead === 'function');
  });

  // ─────────────────────────────────────────────────────────────────
  await section('1. SP-12: the line under Save and Send for Signature is readable, and every error is also a toast', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    const doc = kit.parseTags(B.html());
    ['v2saveStatus', 'v2signStatus'].forEach((id) => {
      const e = doc.byId(id);
      ok('#' + id + ' is a v2-status line with no inline style', !!e && e.classes.indexOf('v2-status') !== -1 && !e.has('style'), e && e.attrs);
      // F6: a screen reader hears a line that is rewritten under the button (the share line already did).
      ok('#' + id + ' is a polite live region (role="status"), so a refusal is read out', !!e && e.attrs && e.attrs.role === 'status' && e.attrs['aria-live'] === 'polite', e && e.attrs);
      // Mutation check (F6): a live region that is hidden from assistive technology says nothing.
      ok('#' + id + ' is not hidden from assistive technology (no aria-hidden, no hidden attribute)', !!e && !e.has('aria-hidden') && !e.has('hidden'), e && e.attrs);
    });
    const css = kit.cssRule(read('docs/pro/css/estimate-send.css'), '.v2-status');
    ok('.v2-status is 13px, not the 10px it was', !!css && css['font-size'] === '13px' && /^1\.[3-6]/.test(css['line-height'] || ''), css);

    // An e-mail send refused because there is no email on file.
    const E = boot();
    await open(E, { leadId: 'L2' });
    E.price();
    const r = await E.T.sendForSignature();
    const t1 = 'Customer email required to send the link — add it in the Customer panel, or use "Present" and Sign Now in person.';
    ok('a refusal is on the line', r === 'failed' && E.el('v2signStatus').textContent === t1, [r, E.el('v2signStatus').textContent]);
    ok('...and is also ONE error toast, so the Saved toast cannot hide it', E.toastsOf(t1).length === 1 && E.toastsOf(t1)[0][2] === 'error', E.calls.filter((c) => c[0] === 'toast'));
    ok('...and the line is scrolled into view', E.el('v2signStatus')._scrolled >= 1, E.el('v2signStatus')._scrolled);

    // Present → Sign Now (in person) refused.
    const S = boot();
    await open(S, { leadId: 'L1' });
    S.price();
    S.el('v2coEmail').value = 'sam@example.test';   // an email with no name
    const rs = await S.T.sendForSignature({ inPerson: true });
    const t2 = 'Co-owner needs a name and an email (or clear both).';
    ok('a refused Sign Now says so on the line', rs === 'failed' && S.el('v2signStatus').textContent === t2, [rs, S.el('v2signStatus').textContent]);
    ok('...and as a toast (the presentation had closed on it)', S.toastsOf(t2).length === 1, S.calls.filter((c) => c[0] === 'toast'));

    // The Kentucky refusal is one toast, not two.
    const K = boot();
    await open(K, { leadId: 'K1' });
    K.insure();
    const rk = await K.T.sendForSignature();
    ok('a Kentucky refusal is ONE toast with the Kentucky sentence', rk === 'ky' && K.toastsOf(KY_SIGN_MSG).length === 1 && K.el('v2signStatus').textContent === KY_SIGN_MSG, [rk, K.calls.filter((c) => c[0] === 'toast')]);

    // A save that cannot start.
    const N = boot();
    await open(N, { leadId: 'L1' });
    await N.V2.save();
    ok('a save with nothing to price says so on the line and as a toast', N.el('v2saveStatus').textContent === 'Add line items to the scope first.' && N.toastsOf('Add line items to the scope first.').length === 1,
      [N.el('v2saveStatus').textContent, N.toasts()]);

    // A good result is not an error toast.
    const G = boot();
    await open(G, { leadId: 'L1' });
    G.price();
    await G.V2.save();
    ok('a saved estimate raises the plain "Estimate saved" toast, with no Firestore in it', G.toasts().indexOf('✓ Estimate saved') !== -1 && !G.toasts().some((m) => /Firestore/.test(m)), G.toasts());
    ok('...and no error toast', !G.calls.some((c) => c[0] === 'toast' && c[2] === 'error'), G.calls.filter((c) => c[0] === 'toast'));
  });

  // ─────────────────────────────────────────────────────────────────
  await section('2. SP-11, SPV-04: the link is made only when the deal and its page reached the server, and a failure says why', async () => {
    // The whole way through works: one upload, one link.
    const G = loadCB({ deals: [fullDeal()] });
    await flush();
    const url = await G.CB.getAcceptLink(G.deal('d1'));
    ok('control: with the deal saved and the page uploaded, the link is made', url === 'https://nobigdealwithjoedeal.com/deal/tok_d1' && G.calls.uploads.length === 1 && G.calls.callables.length === 1, [url, G.calls]);

    // The deal did not save.
    const S = loadCB({ deals: [fullDeal()], syncThrows: true });
    await flush();
    const noSync = await S.CB.getAcceptLink(S.deal('d1'));
    ok('the deal did not save: no link, nothing uploaded, the server is not asked', noSync === null && S.calls.uploads.length === 0 && S.calls.callables.length === 0, S.calls);
    ok('...and the rep is told, as an error', S.calls.toasts.some((t) => t.m === DEAL_NOT_SAVED && t.k === 'error'), S.calls.toasts);

    // The page did not upload.
    const U = loadCB({ deals: [fullDeal()], uploadThrows: true });
    await flush();
    const noUp = await U.CB.getAcceptLink(U.deal('d1'));
    ok('the page did not upload: no link, the server is not asked', noUp === null && U.calls.callables.length === 0, U.calls);
    ok('...and the rep is told, as an error', U.calls.toasts.some((t) => t.m === PAGE_NOT_UPLOADED && t.k === 'error'), U.calls.toasts);
    ok('...the old catch-all is not what he reads', !U.toastTexts().some((m) => /Could not create the accept link/.test(m)), U.toastTexts());

    // A page with no storage at all cannot be uploaded either.
    const NS = loadCB({ deals: [fullDeal()], noStorage: true });
    await flush();
    const noStore = await NS.CB.getAcceptLink(NS.deal('d1'));
    ok('no storage on the page: no link either, with the upload sentence', noStore === null && NS.calls.callables.length === 0 && NS.toastTexts().indexOf(PAGE_NOT_UPLOADED) !== -1, [noStore, NS.toastTexts()]);

    // Each error the server can answer.
    const table = [
      ['permission-denied', 'You do not have permission to make a link for this estimate.', 'error'],
      ['functions/permission-denied', 'You do not have permission to make a link for this estimate.', 'error'],
      ['not-found', 'The saved deal could not be found. Save the estimate and try again.', 'error'],
      ['functions/not-found', 'The saved deal could not be found. Save the estimate and try again.', 'error'],
      ['unavailable', NO_CONNECTION, 'error'],
      ['functions/unavailable', NO_CONNECTION, 'error'],
      ['deadline-exceeded', NO_CONNECTION, 'error'],
      ['resource-exhausted', 'Too many links in a short time. Wait a minute and try again.', 'error'],
      ['internal', 'The link could not be made. Try again.', 'error'],
      ['functions/unauthenticated', 'The link could not be made. Try again.', 'error'],
      [undefined, 'The link could not be made. Try again.', 'error'],
      ['failed-precondition', 'This deal is already accepted. (server text)', 'info'],
      ['functions/failed-precondition', 'This deal is already accepted. (server text)', 'info'],
    ];
    for (const [code, want, kind] of table) {
      const t = loadCB({ deals: [fullDeal()], mintError: { code, message: 'This deal is already accepted. (server text)' } });
      await flush();
      const u = await t.CB.getAcceptLink(t.deal('d1'));
      const hit = t.calls.toasts.filter((x) => x.m === want);
      ok('server answer ' + code + ' -> "' + want.slice(0, 48) + '…" (' + kind + '), no link', u === null && hit.length === 1 && hit[0].k === kind, t.calls.toasts);
      ok('   ...and nothing else is toasted for it', t.calls.toasts.length === 1, t.calls.toasts);
    }

    // The builder: a link that was not made never reaches "Link ready".
    const B = boot({ closeBoard: { createFromEstimate: (est) => ({ id: 'deal_' + est.id }), getAcceptLink: async () => null, markShared: () => {} } });
    await open(B, { leadId: 'L1' });
    B.price();
    const r = await B.V2.sendToHomeowner();
    ok('Send to homeowner with no link: it failed, and "Link ready" was never said', r === 'failed' && !/Link ready/.test(B.el('v2shareStatus').textContent)
      && B.el('v2shareStatus').textContent === 'Could not create the link — see the message and try again.' && B.el('v2shareBox').hidden === true, [r, B.el('v2shareStatus').textContent]);
    ok('...and that is a toast too', B.toastsOf('Could not create the link — see the message and try again.').length === 1, B.toasts());
  });

  // ─────────────────────────────────────────────────────────────────
  await section('3. SP-08, V-03: an address with no state is not called "Kentucky"; e-mail signing stays off (fail closed)', async () => {
    const B = boot();
    await open(B, {});
    B.insure();
    B.typeIn({ name: 'Walk Inn', address: '77 Nowhere Ln' });
    B.T.applyKySigningGate();
    ok('insurance, no state: e-mail signing is off', B.T.kySigningBlocked() === true && B.el('v2signBtn').classList.contains('v2-ky-off'));
    ok('the note says the state cannot be told and what to add, not "Kentucky"', B.el('v2kyNote').hidden === false && B.el('v2kyNote').textContent === KY_UNKNOWN_TYPED, B.el('v2kyNote').textContent);
    ok('the Kentucky contract button is hidden (it cannot be made for an unknown state)', B.el('v2kyContractBtn').hidden === true);
    const r = await B.T.sendForSignature();
    ok('Send for Signature says the same thing, and sends nothing', r === 'ky' && B.el('v2signStatus').textContent === KY_UNKNOWN_TYPED && B.of('callable').length === 0 && B.saves().length === 0, [r, B.el('v2signStatus').textContent]);
    ok('...as one toast', B.toastsOf(KY_UNKNOWN_TYPED).length === 1, B.toasts());
    ok('...and no card was asked first', B.cards.length === 0, B.cards.length);

    // Typing the full address turns it on, with no redraw in between.
    B.typeIn({ address: '77 Nowhere Ln, Mason, OH 45040' });
    ok('a full Ohio address turns e-mail signing on as it is typed', B.T.kySigningBlocked() === false && !B.el('v2signBtn').classList.contains('v2-ky-off') && !B.el('v2cosign').classList.contains('v2-ky-off'));
    ok('...and takes the note and the contract button away', B.el('v2kyNote').hidden === true && B.el('v2kyContractBtn').hidden === true);
    B.typeIn({ address: '77 Nowhere Ln, Mason' });
    ok('deleting the state turns it off again', B.T.kySigningBlocked() === true && B.el('v2signBtn').classList.contains('v2-ky-off') && B.el('v2kyNote').textContent === KY_UNKNOWN_TYPED);

    // A real Kentucky address keeps today's words and today's contract button.
    B.typeIn({ address: '12 Dixie Hwy, Florence, KY 41042' });
    ok('a Kentucky address keeps the Kentucky note and the contract button', B.T.kySigningBlocked() === true && B.el('v2kyNote').hidden === false && B.el('v2kyNote').textContent === KY_NOTE && B.el('v2kyContractBtn').hidden === false, B.el('v2kyNote').textContent);
    const rk = await B.T.sendForSignature();
    ok('...and the Kentucky sentence is what a refusal says', rk === 'ky' && B.el('v2signStatus').textContent === KY_SIGN_MSG, B.el('v2signStatus').textContent);

    // Cash jobs are not touched by any of this (no claim on it, so nothing marks it as insurance).
    const P = boot();
    await open(P, {});
    P.price();
    P.typeIn({ name: 'Walk Inn', address: '77 Nowhere Ln' });
    ok('a cash job with no state is not blocked', P.T.kySigningBlocked() === false && P.el('v2kyNote').hidden === true && P.el('v2signBtn').classList.contains('v2-ky-off') === false);

    // The law module did not load: still fail closed, and the reason is not "Kentucky".
    const M = boot();
    await open(M, {});
    M.insure();
    M.typeIn({ address: '77 Nowhere Ln, Mason, OH 45040' });
    M.W.NBDJurisdiction = undefined;
    M.T.applyKySigningGate();
    ok('without the signing rules: blocked, with its own note and no contract button', M.T.kySigningBlocked() === true && M.el('v2kyNote').textContent === KY_NOT_LOADED && M.el('v2kyContractBtn').hidden === true, M.el('v2kyNote').textContent);
  });

  await section('4. V-4: the builder judges by the address saved on the customer, as the server does, and says so', async () => {
    // A customer whose saved address has no state; the rep types the full one.
    const B = boot();
    await open(B, { leadId: 'LN' });
    B.insure();
    ok('the builder took the saved address', B.st().customer.address === '8 Birch Rd', B.st().customer.address);
    B.T.applyKySigningGate();
    ok('blocked, and the note names the saved address as the thing to fix', B.T.kySigningBlocked() === true && B.el('v2kyNote').textContent === savedText('Nora Nostate'), B.el('v2kyNote').textContent);
    B.typeIn({ address: '8 Birch Rd, Mason, OH 45040' });
    ok('typing the full address in the estimate does NOT turn signing on: the server would refuse it', B.T.kySigningBlocked() === true && B.el('v2kyNote').textContent === savedText('Nora Nostate'), B.el('v2kyNote').textContent);
    const r = await B.T.sendForSignature();
    ok('Send for Signature refuses with the same sentence, before anything is saved or sent', r === 'ky' && B.el('v2signStatus').textContent === savedText('Nora Nostate') && B.of('callable').length === 0 && B.saves().length === 0 && B.writes().length === 0, [r, B.el('v2signStatus').textContent]);
    ok('the Kentucky contract button stays hidden', B.el('v2kyContractBtn').hidden === true);
    ok('the saved address was NOT overwritten (only a blank one is ever filled)', B.fs['leads/LN'].address === '8 Birch Rd', B.fs['leads/LN']);
    // The same estimate, sent anyway, is refused by the server for the same reason: the two agree.
    B.fs['estimates/probe'] = { leadId: 'LN', mode: 'insurance' };
    ok('(the server\'s own classifier refuses this customer too)', ServerKy.classifyLead(B.fs['leads/LN'], B.fs['estimates/probe']).kyInsurance === true);

    // A saved record that keeps its state and ZIP apart is fine.
    const S = boot();
    await open(S, { leadId: 'LS' });
    S.insure();
    S.T.applyKySigningGate();
    ok('a saved address with its state and ZIP in their own fields passes, as it does on the server', S.T.kySigningBlocked() === false && ServerKy.classifyLead(S.fs['leads/LS'], { mode: 'insurance' }).kyInsurance === false);

    // The saved address decides, but a Kentucky address typed over it still holds the job back (it may be the real one).
    const Y = boot();
    await open(Y, { leadId: 'L1' });
    Y.insure();
    Y.T.applyKySigningGate();
    ok('a complete saved Ohio address: e-mail signing is on', Y.T.kySigningBlocked() === false && Y.el('v2kyNote').hidden === true);
    Y.typeIn({ address: '12 Dixie Hwy, Florence, KY 41042' });
    ok('a Kentucky address typed over it turns e-mail signing off, with the Kentucky note and contract button', Y.T.kySigningBlocked() === true && Y.el('v2kyNote').textContent === KY_NOTE && Y.el('v2kyContractBtn').hidden === false, Y.el('v2kyNote').textContent);

    // The customer has no address at all: the typed one decides, and is saved on the customer before the request.
    const C = boot();
    await open(C, { leadId: 'LB' });
    C.insure();
    C.typeIn({ address: '12 Elm St, Mason, OH 45040' });
    ok('no saved address: the typed Ohio address turns signing on', C.T.kySigningBlocked() === false && !C.el('v2signBtn').classList.contains('v2-ky-off'));
    const rc = await C.T.sendForSignature();
    const call = C.of('callable')[0];
    const w = C.writes();
    ok('the request went through', rc === 'sent' && !!call && call[3].refused === false, [rc, call]);
    ok('the typed address was put on the customer record first, as one small write', w.length === 1 && w[0][1] === 'leads/LB' && w[0][2].address === '12 Elm St, Mason, OH 45040'
      && Object.keys(w[0][2]).sort().join() === 'address,updatedAt', w);
    ok('...before the signature request was made', C.calls.findIndex((c) => c[0] === 'updateDoc') < C.calls.findIndex((c) => c[0] === 'callable'));
    ok('...and the rep is told', C.toasts().indexOf('Saved this address on Bo Blank\'s customer record.') !== -1, C.toasts());
    ok('the server saw an Ohio address on the customer (its own test passes)', ServerKy.classifyLead(C.fs['leads/LB'], { mode: 'insurance' }).kyInsurance === false);
    // A plain Save does not write the address.
    const P = boot();
    await open(P, { leadId: 'LB' });
    P.price();
    P.typeIn({ address: '12 Elm St, Mason, OH 45040' });
    await P.V2.save();
    ok('a plain Save leaves the customer\'s address alone (only a signature request needs it there)', P.writes().length === 0 && P.saves().length === 1, [P.writes(), P.saves()]);
  });

  // ─────────────────────────────────────────────────────────────────
  await section('5. SPV-03: an estimate that is out for signature says what to do instead, per button', async () => {
    async function outForSignature() {
      const B = boot();
      await open(B, { leadId: 'L1' });
      B.price();
      const id = await B.V2.save();
      B.fs['estimates/' + id].signatureStatus = 'sent';
      B.calls.length = 0;
      return { B, id };
    }
    const a = await outForSignature();
    const rh = await a.B.V2.sendToHomeowner();
    ok('Send to homeowner: refused, with its own sentence on the save line and as a toast', rh === 'failed' && a.B.el('v2saveStatus').textContent === OUT_HOMEOWNER && a.B.toastsOf(OUT_HOMEOWNER).length === 1, [rh, a.B.el('v2saveStatus').textContent, a.B.toasts()]);
    ok('...nothing was saved, no deal was made', a.B.saves().length === 0 && a.B.of('deal').length === 0, a.B.calls);
    ok('...the old "Save again" sentence is not what he reads', !a.B.toasts().some((m) => /Save again/.test(m)), a.B.toasts());
    ok('...and the line under the button says why, and that nothing was sent (F7)', a.B.el('v2shareStatus').textContent === OUT_HOMEOWNER + ' Nothing was sent.', a.B.el('v2shareStatus').textContent);
    ok('...without a second, vaguer toast on top of the first', !a.B.toasts().some((m) => /did not save/.test(m)), a.B.toasts());

    const b = await outForSignature();
    const rp = await b.B.V2.signOnThisPhone();
    ok('Sign on this phone: its own sentence', rp === 'failed' && b.B.el('v2saveStatus').textContent === OUT_PHONE && b.B.toastsOf(OUT_PHONE).length === 1, [rp, b.B.el('v2saveStatus').textContent, b.B.toasts()]);
    ok('...nothing was saved, no deal was made', b.B.saves().length === 0 && b.B.of('deal').length === 0, b.B.calls);
    ok('...and its own line says why and that nothing was sent (F7)', b.B.el('v2signStatus').textContent === OUT_PHONE + ' Nothing was sent.', b.B.el('v2signStatus').textContent);

    const c = await outForSignature();
    const rs = await c.B.V2.save();
    ok('the Save button keeps its own sentence', rs == null && c.B.el('v2saveStatus').textContent === SAVE_AGAIN_OUT && c.B.toastsOf(SAVE_AGAIN_OUT).length === 1, [rs, c.B.el('v2saveStatus').textContent]);
    ok('...and a later homeowner link does not inherit the other button\'s wording', c.B.toasts().indexOf(OUT_HOMEOWNER) === -1);
    const rh2 = await c.B.V2.sendToHomeowner();
    ok('(after a Save refusal, Send to homeowner still gets its own)', rh2 === 'failed' && c.B.toastsOf(OUT_HOMEOWNER).length === 1, c.B.toasts());
    const rs2 = await c.B.V2.save();
    ok('(and the Save button, tried again, still gets its own)', rs2 == null && c.B.toastsOf(SAVE_AGAIN_OUT).length === 2, c.B.toasts());

    // A signed estimate cannot be sent for signature again: the line under that button says why.
    const g = await outForSignature();
    g.B.fs['estimates/' + g.id].signatureStatus = 'signed';
    const rg = await g.B.T.sendForSignature();
    ok('Send for Signature on a signed estimate: refused, the line says why and that nothing was sent (F7)',
      rg === 'failed' && g.B.of('callable').length === 0 && /^The homeowner signed this estimate/.test(g.B.el('v2signStatus').textContent) && / Nothing was sent\.$/.test(g.B.el('v2signStatus').textContent),
      [rg, g.B.el('v2signStatus').textContent]);
    // The next try is not blamed on an old reason.
    const g2 = await outForSignature();
    g2.B.fs['estimates/' + g2.id].signatureStatus = 'signed';
    await g2.B.T.sendForSignature();
    g2.B.fs['estimates/' + g2.id].signatureStatus = 'sent';
    const rg2 = await g2.B.T.sendForSignature();
    ok('(and once it can go, the old reason is gone)', rg2 === 'sent' && !/Nothing was sent/.test(g2.B.el('v2signStatus').textContent), [rg2, g2.B.el('v2signStatus').textContent]);

    // Send for Signature is allowed to replace the envelope: not refused.
    const d = await outForSignature();
    const rr = await d.B.T.sendForSignature();
    ok('Send for Signature on an out-for-signature estimate is unchanged: it re-sends', rr === 'sent' && d.B.of('callable').length === 1, [rr, d.B.toasts()]);
  });

  // ─────────────────────────────────────────────────────────────────
  await section('6. SPV-07: Email on a Close Board deal with no customer goes to the mail app and says so truthfully', async () => {
    const N = loadCB({ deals: [fullDeal({ id: 'n1', leadId: '' })] });
    await flush();
    await N.CB.sendEmail('n1');
    ok('the e-mail is handed straight to the mail app (the platform is not tried and refused)', N.calls.emails.length === 1 && N.calls.emails[0].forceHandoff === true, N.calls.emails);
    ok('...and it carries the real link', /\/deal\/tok_n1/.test(N.calls.emails[0].body || ''), N.calls.emails[0]);
    ok('...the rep is told why, in plain words', N.toastTexts().indexOf(NO_CUSTOMER_EMAIL) !== -1, N.toastTexts());
    ok('...with no "Platform email failed" in sight', !N.toastTexts().some((m) => /Platform email failed/.test(m)));
    ok('...and the deal is stamped sent as before', N.deal('n1').status === 'sent' && N.deal('n1').sentVia === 'email', N.deal('n1'));

    const U = loadCB({ deals: [fullDeal({ id: 'n2', leadId: null })] });
    await flush();
    await U.CB.sendEmail('n2');
    ok('a deal with a null customer id is handled the same way', U.calls.emails.length === 1 && U.calls.emails[0].forceHandoff === true && U.toastTexts().indexOf(NO_CUSTOMER_EMAIL) !== -1, U.calls.emails);

    const W = loadCB({ deals: [fullDeal({ id: 'w1', leadId: 'L1' })] });
    await flush();
    await W.CB.sendEmail('w1');
    ok('a deal WITH a customer still goes through the platform first', W.calls.emails.length === 1 && !W.calls.emails[0].forceHandoff && W.calls.emails[0].leadId === 'L1', W.calls.emails);
    ok('...and says nothing about a missing customer', W.toastTexts().indexOf(NO_CUSTOMER_EMAIL) === -1, W.toastTexts());

    // No link, no e-mail, and no hand-off message either.
    const F = loadCB({ deals: [fullDeal({ id: 'f1', leadId: '' })], uploadThrows: true });
    await flush();
    await F.CB.sendEmail('f1');
    ok('when the link cannot be made nothing is handed off and the no-customer message is not shown', F.calls.emails.length === 0 && F.toastTexts().indexOf(NO_CUSTOMER_EMAIL) === -1, [F.calls.emails, F.toastTexts()]);
  });

  // ─────────────────────────────────────────────────────────────────
  // Merge check (2026-12-14): main's #3466 refuses a save with a line that has no
  // price. The refusal has to reach the rep once, before this branch's customer
  // card or any write to a customer.
  await section('7. an unpriced line (main #3466) refuses a save and every send in plain words, before any customer is made or written', async () => {
    const UNPRICED = 'Not saved — 1 item has no price: Gutter guard reset. Set it in your cost book or remove the line.';
    // A job-template line whose cost the shop never set: the line #3466 refuses.
    const addUnpriced = (B) => {
      B.W.NBD_XACT_CATALOG.byCode['JT zz-1'] = { code: 'JT zz-1', name: 'Gutter guard reset', description: '', category: 'custom', unit: 'LF',
        materialCost: 0, laborCost: 0, costUnset: true, fixedRetail: null, tier: 'any', source: 'job-template' };
      B.st().scope.push({ code: 'JT zz-1', overrides: { qty: 40 } });
    };
    const made = (B) => B.calls.filter((c) => c[0] === 'made');
    const setup = async (typed) => {
      const B = boot();
      B.W._saveLead = async (p) => { B.calls.push(['made', p]); return 'NEWLEAD'; };
      await open(B, {});
      B.price();
      addUnpriced(B);
      B.typeIn(typed || { name: 'Pat Newman', address: '5 Fir St, Dayton, OH 45402', email: 'pat@example.test', phone: '513-555-0177' });
      return B;
    };

    // control: the line is what the guard sees, and Save names it.
    const S = await setup();
    const r = await S.V2.save();
    ok('Save refuses the unpriced line, names it, and asks nothing first', r == null && S.cards.length === 0 && S.saves().length === 0 && S.el('v2saveStatus').textContent === UNPRICED,
      [r, S.cards.length, S.saves(), S.el('v2saveStatus').textContent]);
    ok('...and says it once (one toast, not the same sentence twice)', S.toastsOf(UNPRICED).length === 1, S.toasts());
    ok('...no customer was made', made(S).length === 0 && S.writes().length === 0, S.calls);

    // Send for Signature: refused up front, so the card never asks and nothing is made.
    const G = await setup();
    G.answers.push('new');
    const rs = await G.T.sendForSignature();
    ok('Send for Signature: refused', rs === 'failed', rs);
    ok('...before the card: it was not asked "who is this for", and no customer was made or written to', G.cards.length === 0 && made(G).length === 0 && G.writes().length === 0 && G.saves().length === 0,
      [G.cards.length, made(G), G.writes(), G.saves()]);
    ok('...the line under Send carries the reason and says nothing was sent', G.el('v2signStatus').textContent === UNPRICED + ' Nothing was sent.', G.el('v2signStatus').textContent);
    ok('...ONE toast with the reason, and no vaguer second one', G.toastsOf(UNPRICED).length + G.toastsOf(UNPRICED + ' Nothing was sent.').length === 1 && !G.toasts().some((m) => /The estimate did not save/.test(m)), G.toasts());
    ok('...the server was never asked', G.of('callable').length === 0, G.of('callable'));

    // Send to homeowner / Sign on this phone share the same front door.
    const H = await setup();
    H.answers.push('new');
    const rh = await H.V2.sendToHomeowner();
    ok('Send to homeowner: refused, no card, no customer made, nothing saved', rh === 'failed' && H.cards.length === 0 && made(H).length === 0 && H.saves().length === 0, [rh, H.cards.length, made(H), H.saves()]);
    ok('...with the reason on its line and ONE toast', /no price: Gutter guard reset/.test(H.el('v2shareStatus').textContent) && H.toasts().filter((m) => /no price: Gutter guard reset/.test(m)).length === 1,
      [H.el('v2shareStatus').textContent, H.toasts()]);

    // Control: a priced estimate still goes on to ask, so the early check is not simply refusing everything.
    const P = boot();
    P.W._saveLead = async (p) => { P.calls.push(['made', p]); return 'NEWLEAD'; };
    await open(P, {});
    P.price();
    P.typeIn({ name: 'Pat Newman', address: '5 Fir St, Dayton, OH 45402', email: 'pat@example.test' });
    P.answers.push('cancel');
    await P.T.sendForSignature();
    ok('control: a fully priced estimate still reaches the customer card', P.cards.length === 1, P.cards.length);
  });

  await section('8. C2 / F1: only the client\'s own "no signal" is said as "nothing was sent"; a timeout or a server "INTERNAL" is not (replay 2026-12-14, final fix F1)', async () => {
    const OFFLINE = 'No connection, so nothing was sent. Try again when you have signal.';
    // functions/esign-envelope.js dispatchToSigner emails the homeowner BEFORE it saves (timeoutSeconds 60): after a
    // 60 s timeout, or a crash after the email, the email may have gone out. No claim either way, and no "try again".
    const UNSURE = 'We could not confirm it was sent. Check the estimate\'s status before sending again.';
    const send = async (thrown, o) => {
      const B = boot();
      await open(B, { leadId: 'L1' });
      B.price();
      B.W._httpsCallable = () => async () => { B.calls.push(['callable-thrown']); throw thrown; };
      const r = await B.T.sendForSignature(o);
      return { B, r, line: B.el('v2signStatus').textContent, toasts: B.toasts() };
    };
    const claimsNothingSent = (line) => /nothing was sent|No connection|try again when you have signal/i.test(line);
    // The Firebase client, on a status-0 network failure: code "functions/internal", message "internal".
    let a = await send(Object.assign(new Error('internal'), { code: 'functions/internal' }));
    ok('code functions/internal with message "internal": the line says there was no connection and nothing was sent', a.r === 'failed' && a.line === OFFLINE, [a.r, a.line]);
    ok('...and the toast says the same, not "internal"', a.toasts.indexOf(OFFLINE) !== -1 && a.toasts.indexOf('internal') === -1, a.toasts);
    ok('...the callable really was reached (this is the send step, not an earlier refusal)', a.B.calls.some((c) => c[0] === 'callable-thrown'), a.B.calls.map((c) => c[0]));
    a = await send({ message: 'internal' });
    ok('a bare { message: "internal" } with no code says it in words too', a.line === OFFLINE && a.toasts.indexOf('internal') === -1, [a.line, a.toasts]);
    a = await send(Object.assign(new Error('unavailable'), { code: 'functions/unavailable' }));
    ok('functions/unavailable (no answer at all): nothing was sent', a.line === OFFLINE, a.line);
    a = await send(Object.assign(new Error('internal'), { code: 'functions/internal' }), { inPerson: true });
    ok('Sign Now (in person) says it the same way', a.line === OFFLINE, a.line);
    a = await send(Object.assign(new Error('internal'), { code: 'internal' }));
    ok('the code without the "functions/" prefix is the same', a.line === OFFLINE, a.line);

    // F1: a timeout, or a server that answered "INTERNAL", may have sent the email: no claim either way.
    a = await send(Object.assign(new Error('deadline-exceeded'), { code: 'functions/deadline-exceeded' }));
    ok('F1: functions/deadline-exceeded (the email may already be out): "could not confirm", not "nothing was sent"', a.r === 'failed' && a.line === UNSURE && !claimsNothingSent(a.line), [a.r, a.line]);
    ok('...the toast says the same, and the callable was reached once', a.toasts.indexOf(UNSURE) !== -1 && a.B.calls.filter((c) => c[0] === 'callable-thrown').length === 1, [a.toasts, a.B.calls.map((c) => c[0])]);
    a = await send(Object.assign(new Error('INTERNAL'), { code: 'functions/internal' }));
    ok('F1: a server 500 that came back with the message "INTERNAL" (a crash after the email): could not confirm', a.line === UNSURE && !claimsNothingSent(a.line), a.line);
    ok('...and no toast says "nothing was sent" or shows the raw word', a.toasts.indexOf(UNSURE) !== -1 && !a.toasts.some((m) => claimsNothingSent(m) || m === 'INTERNAL'), a.toasts);
    a = await send({ message: 'Internal' });
    ok('F1 (flipped on purpose): the case of the message matters, "Internal" is not the client\'s own "internal"', a.line === UNSURE, a.line);
    a = await send({ message: 'FUNCTIONS/INTERNAL' });
    ok('F1: "FUNCTIONS/INTERNAL" is the same as "INTERNAL"', a.line === UNSURE, a.line);
    a = await send(Object.assign(new Error('internal'), { code: 'functions/deadline-exceeded' }));
    ok('F1: the word "internal" under a deadline-exceeded code is not a no-signal failure either', a.line === UNSURE, a.line);
    a = await send(Object.assign(new Error('DEADLINE_EXCEEDED'), { code: 'functions/deadline-exceeded' }));
    ok('F1: a server-worded deadline (DEADLINE_EXCEEDED)', a.line === UNSURE, a.line);
    a = await send(Object.assign(new Error('UNAVAILABLE'), { code: 'functions/unavailable' }));
    ok('F1: "unavailable" is no answer at all in any case: nothing was sent', a.line === OFFLINE, a.line);
    // Mutation check (F1): the word is read from the message first and from the code only when there is no message.
    a = await send({ message: 'unavailable' });
    ok('F1: a bare { message: "unavailable" } with no code: nothing was sent (the message is read without a code)', a.r === 'failed' && a.line === OFFLINE, [a.r, a.line]);
    a = await send(Object.assign(new Error('unavailable'), { code: 'functions/internal' }));
    ok('F1: the message "unavailable" under another code is read as the message says: nothing was sent', a.line === OFFLINE, a.line);

    // Either field can carry the word alone: the message with no code, or the code with no message.
    a = await send({ message: 'functions/internal' });
    ok('a message that still carries the "functions/" prefix is the same as "internal"', a.line === OFFLINE, a.line);
    a = await send({ message: '  internal  ' });
    ok('...and padding around the message does not hide it', a.line === OFFLINE, a.line);
    a = await send({ message: '  INTERNAL  ' });
    ok('...nor does it turn "INTERNAL" into the lowercase word', a.line === UNSURE, a.line);
    for (const [code, want, what] of [
      ['functions/unavailable', OFFLINE, 'nothing was sent'],
      ['unavailable', OFFLINE, 'nothing was sent'],
      ['FUNCTIONS/UNAVAILABLE', OFFLINE, 'nothing was sent'],
      ['functions/deadline-exceeded', UNSURE, 'could not confirm'],
      ['deadline-exceeded', UNSURE, 'could not confirm'],
      ['functions/internal', UNSURE, 'could not confirm'],
      ['internal', UNSURE, 'could not confirm'],
    ]) {
      a = await send(Object.assign(new Error(''), { code }));
      ok('no words at all, only the code "' + code + '": ' + what + ' (a code alone cannot show the client\'s own status-0 "internal")', a.line === want && a.toasts.indexOf(want) !== -1, [a.line, a.toasts]);
    }

    // Control: a sentence the server wrote is shown as it is.
    const SERVER = 'That email isn\'t on this customer\'s record.';
    a = await send(Object.assign(new Error(SERVER), { code: 'functions/failed-precondition' }));
    ok('control: a server-sent readable message is kept as it is', a.line === SERVER && a.toasts.indexOf(SERVER) !== -1, [a.line, a.toasts]);
    a = await send(Object.assign(new Error('The contract could not be built. Try again in a minute.'), { code: 'functions/internal' }));
    ok('control: a server-sent message on an "internal" error is kept as well', a.line === 'The contract could not be built. Try again in a minute.', a.line);
    a = await send(Object.assign(new Error('The contract could not be built. Try again in a minute.'), { code: 'functions/deadline-exceeded' }));
    ok('control: a server-sent message on a deadline code is kept as well', a.line === 'The contract could not be built. Try again in a minute.', a.line);
    // Nothing to say at all: the old fallback.
    a = await send(Object.assign(new Error(''), { code: 'functions/unknown' }));
    ok('an error with no words falls back to the old sentence', a.line === 'Could not send for signature — try again.', a.line);
    // The rep who taps Send again after "could not confirm" is not locked out: the button is back and a send goes out.
    const R = boot();
    await open(R, { leadId: 'L1' });
    R.price();
    let nCalls = 0;
    R.W._httpsCallable = () => async () => { nCalls++; if (nCalls === 1) throw Object.assign(new Error('deadline-exceeded'), { code: 'functions/deadline-exceeded' }); return { data: { ok: true, link: 'https://example.test/sign/abc', emailed: true } }; };
    const r1 = await R.T.sendForSignature();
    const r2 = await R.T.sendForSignature();
    ok('after "could not confirm" a second tap sends (the button is not left stuck)', r1 === 'failed' && r2 === 'sent' && nCalls === 2, [r1, r2, nCalls]);
  });

  await section('9. C3: the result of a send is scrolled to the middle, clear of the step bar (replay 2026-12-14)', async () => {
    // At 390x844 the line under Send for Signature sat in the last 85px of the scrolling
    // area, under the bar with Back and Total: "Sent to ..." was there, but out of sight.
    // A line is put in the middle of the scrolling area ("nearest" leaves it flush with
    // the bar, and a line that says it worked was not scrolled at all).
    const centred = (el) => !!el && el._scrolled >= 1 && !!el._scrollOpts && el._scrollOpts.block === 'center';
    const S = boot();
    await open(S, { leadId: 'L1' });
    S.price();
    const rs = await S.T.sendForSignature();
    ok('a send that goes out says so', rs === 'sent' && /^✓ Sent to devon@example\.test/.test(S.el('v2signStatus').textContent), [rs, S.el('v2signStatus').textContent]);
    ok('...and the line is scrolled to the middle of the scrolling area', centred(S.el('v2signStatus')), [S.el('v2signStatus')._scrolled, S.el('v2signStatus')._scrollOpts]);
    ok('...once: the progress lines on the way ("Saving the estimate…") are not scrolled to', S.el('v2signStatus')._scrolled === 1, S.el('v2signStatus')._scrolled);

    const F = boot();
    await open(F, { leadId: 'L1' });
    F.price();
    F.W._httpsCallable = () => async () => { throw Object.assign(new Error('internal'), { code: 'functions/internal' }); };
    const rf = await F.T.sendForSignature();
    ok('a send that fails says so', rf === 'failed' && /No connection/.test(F.el('v2signStatus').textContent), [rf, F.el('v2signStatus').textContent]);
    ok('...and that line is scrolled to the middle too', centred(F.el('v2signStatus')), [F.el('v2signStatus')._scrolled, F.el('v2signStatus')._scrollOpts]);
    ok('...once, as well', F.el('v2signStatus')._scrolled === 1, F.el('v2signStatus')._scrolled);

    const R = boot();
    await open(R, { leadId: 'L2' });
    R.price();
    const rr = await R.T.sendForSignature();
    ok('a refusal before the send (no email) is scrolled to the middle as well', rr === 'failed' && centred(R.el('v2signStatus')), [rr, R.el('v2signStatus')._scrollOpts]);

    // A page whose element has no scrollIntoView (an old browser): the send still ends cleanly.
    const O = boot();
    await open(O, { leadId: 'L1' });
    O.price();
    O.el('v2signStatus').scrollIntoView = undefined;
    let threw = null, ro = null;
    try { ro = await O.T.sendForSignature(); } catch (e) { threw = e; }
    ok('with no scrollIntoView on the page the send still completes', !threw && ro === 'sent' && /^✓ Sent to/.test(O.el('v2signStatus').textContent), [String(threw), ro]);
  });

  await section('10. C10: a rep on a teammate\'s estimate is told whose it is; a refusal that retrying cannot fix does not say "try again" (replay 2026-12-14)', async () => {
    const TEAM = 'This estimate belongs to a teammate. Ask them to send it, or ask a manager.';
    const denied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    // An estimate this builder saved and that the rules now refuse to update (a rep, a teammate's estimate).
    // owner: whose estimate the saved copy is. A teammate's ('u2') unless said (the rep is 'u1'); null = no owner on it.
    // (Before F2 the fixture left the rep's own uid on it and the wording ignored the owner.)
    async function savedThen(err, owner) {
      const B = boot();
      await open(B, { leadId: 'L1' });
      B.price();
      const id = await B.V2.save();
      const doc = B.fs['estimates/' + id];
      if (owner === null) delete doc.userId; else doc.userId = owner === undefined ? 'u2' : owner;
      B.W._saveEstimate = async () => { throw err; };
      return { B, id };
    }

    const S = await savedThen(denied());
    ok('fixture: the first save landed', !!S.id && S.B.saves().length === 1, [S.id, S.B.saves()]);
    const rs = await S.B.T.sendForSignature();
    ok('Send for Signature: nothing was sent', rs === 'failed' && S.B.of('callable').length === 0, [rs, S.B.of('callable')]);
    ok('the line says whose estimate it is and what to do, and that nothing was sent', S.B.el('v2signStatus').textContent === TEAM + ' Nothing was sent.', S.B.el('v2signStatus').textContent);
    ok('one toast says it, and no toast shows the raw permission words', S.B.toastsOf(TEAM).length === 1 && !S.B.toasts().some((m) => /insufficient permissions|Save error/i.test(m)), S.B.toasts());

    const P = await savedThen(denied());
    const rp = await P.B.V2.save();
    ok('a plain Save says the same on its own line, once as a toast', rp == null && P.B.el('v2saveStatus').textContent === TEAM && P.B.toastsOf(TEAM).length === 1, [rp, P.B.el('v2saveStatus').textContent, P.B.toasts()]);
    ok('...and the line was not left as "Save error"', !/Save error/.test(P.B.el('v2saveStatus').textContent), P.B.el('v2saveStatus').textContent);

    const O = await savedThen(Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' }));
    await O.B.V2.save();
    ok('control: any other error keeps its own words', O.B.el('v2saveStatus').textContent === 'Save error: Failed to get document because the client is offline.', O.B.el('v2saveStatus').textContent);

    const N = boot();
    await open(N, { leadId: 'L1' });
    N.price();
    N.W._saveEstimate = async () => { throw denied(); };
    await N.V2.save();
    ok('control: a refusal on an estimate that was never saved is not called a teammate\'s', N.el('v2saveStatus').textContent === 'Save error: Missing or insufficient permissions.', N.el('v2saveStatus').textContent);

    // Either part of the error can say "no permission": the code with other words, or the words with no code.
    const shapes = [
      ['the code alone (other words)', Object.assign(new Error('denied'), { code: 'permission-denied' })],
      ['the code in capitals', Object.assign(new Error('denied'), { code: 'PERMISSION-DENIED' })],
      ['the words alone (no code)', new Error('Missing or insufficient permissions.')],
      ['the words in another case', new Error('MISSING OR INSUFFICIENT PERMISSIONS')],
    ];
    for (const [what, err] of shapes) {
      const X = await savedThen(err);
      await X.B.V2.save();
      ok('a refusal given as ' + what + ' is a teammate\'s estimate too', X.B.el('v2saveStatus').textContent === TEAM, X.B.el('v2saveStatus').textContent);
    }

    // F2 (2026-12-14): the same refusal on the rep's OWN estimate is a session, role or App Check problem, not a
    // teammate: the old wording stays. The teammate wording needs the saved estimate's owner to differ from the rep.
    const RAW = 'Save error: Missing or insufficient permissions.';
    for (const [what, owner] of [['the rep\'s own estimate (userId = the rep)', 'u1'], ['an estimate with no owner on it', null], ['an estimate whose owner is blank', ''], ['an owner that is not text', 7]]) {
      const Y = await savedThen(denied(), owner);
      const rY = await Y.B.V2.save();
      ok('F2: permission-denied on ' + what + ': the save line keeps the old wording, not the teammate\'s', rY == null && Y.B.el('v2saveStatus').textContent === RAW, [rY, Y.B.el('v2saveStatus').textContent]);
      ok('...and no toast calls it a teammate\'s', Y.B.toastsOf(TEAM).length === 0 && !Y.B.toasts().some((m) => /teammate/i.test(m)), Y.B.toasts());
      const Z = await savedThen(denied(), owner);
      const rZ = await Z.B.T.sendForSignature();
      ok('F2: ...and Send for Signature on ' + what + ' does not say whose it is either', rZ === 'failed' && Z.B.of('callable').length === 0 && !/teammate/i.test(Z.B.el('v2signStatus').textContent) && Z.B.el('v2signStatus').textContent === 'The estimate did not save — nothing was sent.', [rZ, Z.B.el('v2signStatus').textContent]);
    }
    // A teammate's estimate by a different spelling of the owner is still a teammate's; the rep's own uid is not.
    const T2 = await savedThen(denied(), 'someone-else');
    await T2.B.V2.save();
    ok('F2: control: an estimate owned by anyone else is a teammate\'s', T2.B.el('v2saveStatus').textContent === TEAM, T2.B.el('v2saveStatus').textContent);
    // The owner is read at the save: an estimate handed over between two saves (Assign / reopen) is judged by who owns it now.
    const H2 = await savedThen(denied(), 'u1');
    await H2.B.V2.save();
    H2.B.fs['estimates/' + H2.id].userId = 'u2';
    await H2.B.V2.save();
    ok('F2: the owner is read again at every save (first own, then a teammate\'s)', H2.B.el('v2saveStatus').textContent === TEAM, H2.B.el('v2saveStatus').textContent);
    // Mutation checks (F2). A user id is compared exactly (Firebase ids are case-sensitive); with no signed-in id to compare
    // against, nothing is called a teammate's; and a refused Save as copy is a NEW estimate, not the teammate's one that was
    // refused a moment ago (the owner read for that save is still in hand).
    const CS = await savedThen(denied(), 'U1');
    await CS.B.V2.save();
    ok('F2: "U1" is not the rep "u1" (ids are compared exactly): a teammate\'s estimate', CS.B.el('v2saveStatus').textContent === TEAM, CS.B.el('v2saveStatus').textContent);
    const NU = await savedThen(denied(), 'u2');
    NU.B.W._saveEstimate = async () => { NU.B.W._user = { uid: '' }; throw denied(); };   // the session ended while the save was in flight
    await NU.B.V2.save();
    ok('F2: the session ended during the save (no signed-in id to compare with): the old wording, not "a teammate\'s"', NU.B.el('v2saveStatus').textContent === RAW && NU.B.toastsOf(TEAM).length === 0, [NU.B.el('v2saveStatus').textContent, NU.B.toasts()]);
    const CP = await savedThen(denied(), 'u2');
    await CP.B.V2.save();
    ok('F2: fixture: the save of the teammate\'s estimate was refused as theirs', CP.B.el('v2saveStatus').textContent === TEAM, CP.B.el('v2saveStatus').textContent);
    const rCopy = await CP.B.V2.saveAsCopy();
    ok('F2: Save as copy, refused for another reason, is a new estimate\'s refusal: the old wording, not "belongs to a teammate"', rCopy == null && CP.B.el('v2saveStatus').textContent === RAW && CP.B.toastsOf(TEAM).length === 1, [rCopy, CP.B.el('v2saveStatus').textContent, CP.B.toasts()]);

    // The homeowner link: the server refuses a deal link on a teammate's estimate, and a second try cannot change that.
    const REF = 'This estimate belongs to a teammate, so a deal link made here would not be tied to it (no price check, and the accepted package would not reach their estimate). Use Send for Signature, or ask the estimate\'s owner to send the deal link.';
    const NOCONN = 'No connection, so the link was not made. Try again when you have signal.';
    const refusalFor = async (code, message) => {
      const t = loadCB({ deals: [fullDeal()], mintError: { code, message } });
      await flush();
      const u = await t.CB.getAcceptLink(t.deal('d1'));
      return { u, why: t.CB.linkRefusal && t.CB.linkRefusal('d1'), toasts: t.toastTexts() };
    };
    let a = await refusalFor('functions/failed-precondition', REF);
    ok('close-board: a refusal that retrying cannot fix says so, with the words it toasted', a.u === null && !!a.why && a.why.retry === false && a.why.text === REF && a.toasts.length === 1 && a.toasts[0] === REF, [a.u, a.why, a.toasts]);
    a = await refusalFor('permission-denied', 'x');
    ok('close-board: "no permission" cannot be fixed by trying again either', !!a.why && a.why.retry === false && a.why.text === 'You do not have permission to make a link for this estimate.', a.why);
    a = await refusalFor('unavailable', 'x');
    ok('close-board: no signal is worth another try', !!a.why && a.why.retry === true && a.why.text === NOCONN, a.why);
    a = await refusalFor('internal', 'x');
    ok('close-board: an unknown answer is worth another try', !!a.why && a.why.retry === true, a.why);
    const ok1 = loadCB({ deals: [fullDeal()] });
    await flush();
    const url = await ok1.CB.getAcceptLink(ok1.deal('d1'));
    ok('close-board: a link that was made leaves no refusal', !!url && ok1.CB.linkRefusal('d1') === null, [url, ok1.CB.linkRefusal('d1')]);
    // A refusal is the answer to THAT try: the next try that works must not inherit it.
    const retryOpts = { deals: [fullDeal()], mintError: { code: 'permission-denied', message: 'x' } };
    const rt = loadCB(retryOpts);
    await flush();
    const refused = await rt.CB.getAcceptLink(rt.deal('d1'));
    const kept = rt.CB.linkRefusal('d1');
    delete retryOpts.mintError;
    const made = await rt.CB.getAcceptLink(rt.deal('d1'));
    ok('close-board: a try that works after a refusal clears it (the refusal is not remembered into the next try)', refused === null && !!kept && kept.retry === false && !!made && rt.CB.linkRefusal('d1') === null, [refused, kept, made, rt.CB.linkRefusal('d1')]);

    // The stand-in answers for the deals it made, by id (a refusal for another deal is not this one's).
    const madeDeals = [];
    const mkB = (why) => boot({ closeBoard: { createFromEstimate: (est) => { const d = { id: 'deal_' + est.id }; madeDeals.push(d.id); return d; }, getAcceptLink: async () => null, linkRefusal: (id) => (madeDeals.indexOf(id) !== -1 ? why : null), markShared: () => {} } });
    const H = mkB({ retry: false, text: REF });
    await open(H, { leadId: 'L1' });
    H.price();
    const rh = await H.V2.sendToHomeowner();
    ok('Send to homeowner, refused for good: the line carries the refusal, with no "try again"', rh === 'failed' && H.el('v2shareStatus').textContent === REF && !/try again/i.test(H.el('v2shareStatus').textContent), [rh, H.el('v2shareStatus').textContent]);
    ok('...as an error line', H.el('v2shareStatus').classList.contains('v2-status-err'), null);
    ok('...and it is not toasted a second time (close-board already did)', H.toasts().filter((m) => m === REF).length === 0 && H.toasts().filter((m) => /Could not create the link/.test(m)).length === 0, H.toasts());
    const W2 = mkB({ retry: true, text: NOCONN });
    await open(W2, { leadId: 'L1' });
    W2.price();
    await W2.V2.sendToHomeowner();
    ok('control: a refusal worth another try keeps the old line', W2.el('v2shareStatus').textContent === 'Could not create the link — see the message and try again.', W2.el('v2shareStatus').textContent);
    const W3 = mkB({ retry: false, text: '' });
    await open(W3, { leadId: 'L1' });
    W3.price();
    await W3.V2.sendToHomeowner();
    ok('control: a refusal with no words to show leaves the old line, not a blank one', W3.el('v2shareStatus').textContent === 'Could not create the link — see the message and try again.', W3.el('v2shareStatus').textContent);
  });

  await section('11. C11: the message to the homeowner has one period after a company name that ends in one (replay 2026-12-14)', async () => {
    // "Here's your roof estimate from Sample Roofing Co.. Compare the options..." (two periods).
    const textFor = async (brand) => {
      const B = boot();
      B.W._brand = () => brand;
      await open(B, { leadId: 'L1' });
      B.price();
      await B.V2.sendToHomeowner();
      return (B.T.lastShare() || {}).text || '';
    };
    const TAIL = ' Compare the options and sign here: https://example.test/deal/deal_';
    let t = await textFor({ name: 'Sample Roofing Co.' });
    ok('a name ending in a period: one period, then the next sentence', t.indexOf('Hi Devon! Here\'s your roof estimate from Sample Roofing Co.' + TAIL) === 0 && !/\.\./.test(t), t);
    t = await textFor({ name: 'Sample Roofing' });
    ok('a name with none gets the sentence\'s own', t.indexOf('Hi Devon! Here\'s your roof estimate from Sample Roofing.' + TAIL) === 0, t);
    t = await textFor({ legalName: 'Sample Roofing Co.', name: 'Sample' });
    ok('the legal name is the one used, and it is treated the same', t.indexOf('from Sample Roofing Co.' + TAIL) !== -1 && !/\.\./.test(t), t);
    t = await textFor({ name: 'Sample Roofing Co.. ' });
    ok('only one trailing period is taken off (and spaces are not text)', t.indexOf('from Sample Roofing Co..' + TAIL) !== -1, t);
    t = await textFor({ name: 'St. Louis Roofing Co.' });
    ok('only the period at the END of the name goes (an inner one stays, and the trailing one is not left behind)', t.indexOf('from St. Louis Roofing Co.' + TAIL) !== -1 && !/\.\./.test(t), t);
    t = await textFor(null);
    ok('no company name: no "from", and the sentence still ends', t.indexOf('Hi Devon! Here\'s your roof estimate.' + TAIL) === 0, t);
  });

  await section('12. SP-07: the customer page shows "Estimate sent", so the send puts the date and the amount on the estimate, only when the email really went out (owner decision 2026-12-15)', async () => {
    const stamps = (B) => B.calls.filter((c) => c[0] === 'updateDoc' && /^estimates\//.test(c[1]));
    const centsOf = (est) => Math.round(Number(est.grandTotal != null ? est.grandTotal : est.total) * 100);
    const ids = (B) => B.saves().map((s) => s.id);
    const link = 'https://example.test/pro/esign.html?t=LINK';

    // A send that goes out by email: one small write, after the request, with the stored total in cents.
    const S = boot();
    await open(S, { leadId: 'L1' });
    S.price();
    const rs = await S.T.sendForSignature();
    await flush(30);
    const id = ids(S)[0];
    const w = stamps(S);
    ok('fixture: the send went out by email', rs === 'sent' && !!id && S.of('callable').length === 1, [rs, id]);
    ok('exactly one write on the estimate, after the request was made', w.length === 1 && w[0][1] === 'estimates/' + id
      && S.calls.findIndex((c) => c[0] === 'updateDoc' && /^estimates\//.test(c[1])) > S.calls.findIndex((c) => c[0] === 'callable'), w);
    ok('it carries the date (a server timestamp) and the amount in cents, and nothing else',
      w.length === 1 && Object.keys(w[0][2]).sort().join() === 'signatureSentAt,signatureSentCents' && w[0][2].signatureSentAt === 'ts', w[0] && w[0][2]);
    const stored = S.fs['estimates/' + id] || {};
    ok('the amount is the saved total in whole cents (an integer above zero), not a typed or cost figure',
      w.length === 1 && Number.isInteger(w[0][2].signatureSentCents) && w[0][2].signatureSentCents > 0 && w[0][2].signatureSentCents === centsOf(stored), [w[0] && w[0][2], stored.grandTotal, stored.total]);

    // Sends that did not email the homeowner write nothing to the estimate (owner: only when the email really went out).
    const none = async (label, setup, run) => {
      const B = boot();
      await open(B, { leadId: (setup && setup.lead) || 'L1' });
      (setup && setup.prep) ? setup.prep(B) : B.price();
      const r = await run(B);
      await flush(30);
      ok(label, stamps(B).length === 0, [r, stamps(B)]);
      return { B, r };
    };
    await none('an in-person Sign Now (nothing is emailed) writes nothing', null, (B) => B.T.sendForSignature({ inPerson: true }));
    await none('"Link ready, the email did not go out" (link only) writes nothing', null, (B) => {
      B.W._httpsCallable = () => async () => ({ data: { ok: true, emailed: false, link } });
      return B.T.sendForSignature();
    });
    await none('a request that throws writes nothing', null, (B) => {
      B.W._httpsCallable = () => async () => { throw Object.assign(new Error('internal'), { code: 'functions/internal' }); };
      return B.T.sendForSignature();
    });
    await none('a request answered "not ok" writes nothing', null, (B) => {
      B.W._httpsCallable = () => async () => ({ data: { ok: false } });
      return B.T.sendForSignature();
    });
    await none('an answer with no link writes nothing', null, (B) => {
      B.W._httpsCallable = () => async () => ({ data: { ok: true, emailed: true } });
      return B.T.sendForSignature();
    });
    await none('a refusal before the send (no email on the customer) writes nothing', { lead: 'L2' }, (B) => B.T.sendForSignature());
    await none('a Kentucky refusal writes nothing', { lead: 'K1', prep: (B) => B.insure() }, (B) => B.T.sendForSignature());
    await none('an unpriced estimate (nothing to send) writes nothing', { prep: () => {} }, (B) => B.T.sendForSignature());

    // A stored estimate with no usable total is never stamped (the line would show a made-up amount).
    for (const bad of [0, -5, 'abc', null]) {
      const B = boot();
      await open(B, { leadId: 'L1' });
      B.price();
      B.W._httpsCallable = () => async (arg) => {
        const eid = arg.estimateId;
        B.fs['estimates/' + eid].grandTotal = bad;
        delete B.fs['estimates/' + eid].total;
        return { data: { ok: true, emailed: true, link } };
      };
      const r = await B.T.sendForSignature();
      await flush(30);
      ok('a stored total of ' + JSON.stringify(bad) + ' writes nothing (and the send itself still reports sent)', r === 'sent' && stamps(B).length === 0, [r, stamps(B)]);
    }

    // The stamp never holds up or breaks the send.
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(String(e && e.message || e));
    process.on('unhandledRejection', onUnhandled);
    try {
      const R = boot();
      await open(R, { leadId: 'L1' });
      R.price();
      const realUpdate = R.W.updateDoc;
      R.W.updateDoc = async (ref, data) => {
        if (/^estimates\//.test(ref.path)) { R.calls.push(['updateDoc', ref.path, JSON.parse(JSON.stringify(data))]); throw Object.assign(new Error('Missing or insufficient permissions for devon@example.test'), { code: 'permission-denied' }); }
        return realUpdate(ref, data);
      };
      const rr = await R.T.sendForSignature();
      await flush(40);
      ok('a refused stamp write: the send still says it went out', rr === 'sent' && /^✓ Sent to devon@example\.test/.test(R.el('v2signStatus').textContent), [rr, R.el('v2signStatus').textContent]);
      ok('...the write was tried once, and the rep is not shown an error for it', stamps(R).length === 1 && !R.toasts().some((t) => /permission|stamp|sent line/i.test(t)), [stamps(R).length, R.toasts()]);
      ok('...nothing is left unhandled, and the console line names no customer', unhandled.length === 0 && R.env.logs.some((l) => /estimate-sent stamp failed/.test(l)) && !R.env.logs.some((l) => /devon@example\.test/.test(l)), [unhandled, R.env.logs]);

      const H = boot();
      await open(H, { leadId: 'L1' });
      H.price();
      const realUpdate2 = H.W.updateDoc;
      H.W.updateDoc = (ref, data) => (/^estimates\//.test(ref.path) ? new Promise(() => {}) : realUpdate2(ref, data));
      const rh = await Promise.race([H.T.sendForSignature(), tick(800).then(() => 'timeout')]);
      ok('a stamp write that never answers does not hold the send up (the button is freed)', rh === 'sent' && H.el('v2signBtn').disabled === false, [rh, H.el('v2signBtn').disabled]);
    } finally { process.removeListener('unhandledRejection', onUnhandled); }

    // A re-send restamps with the new send.
    const T2 = boot();
    await open(T2, { leadId: 'L1' });
    T2.price(2000);
    await T2.T.sendForSignature();
    await flush(30);
    T2.price(3500);
    const r2 = await T2.T.sendForSignature();
    await flush(30);
    const w2 = stamps(T2);
    const id2 = ids(T2)[0];
    ok('a re-send writes again, with the total of the version just sent', r2 === 'sent' && w2.length === 2 && w2[1][2].signatureSentCents === centsOf(T2.fs['estimates/' + id2]) && w2[1][2].signatureSentCents !== w2[0][2].signatureSentCents, w2.map((c) => c[2]));

    // A copy is a new estimate that was never sent: Duplicate must not carry the "Estimate sent" stamp onto it (found in
    // review: a copy attached to a customer printed the original's date and amount, and the needs-attention list read it
    // as a stale send). The REAL window._duplicateEstimate runs from dashboard-bootstrap.module.js on a stubbed store.
    {
      const boot4 = read('docs/pro/js/dashboard-bootstrap.module.js');
      const dStart = boot4.indexOf('window._duplicateEstimate = async (id) => {');
      const dEnd = boot4.indexOf('\n  };\n', dStart);
      ok('fixture: the real _duplicateEstimate is found in dashboard-bootstrap.module.js', dStart > 0 && dEnd > dStart);
      const written = [];
      const Wd = { _user: { uid: 'u1' }, _estimates: [{ id: 'E1', name: 'Oak roof', grandTotal: 12345.67, leadId: 'L1', signatureStatus: 'sent', signatureEnvelopeId: 'env1', signedPrice: 99, signatureSentAt: new Date(1700000000000), signatureSentCents: 1234567 }] };
      const run = new Function('window', 'addDoc', 'collection', 'serverTimestamp', 'loadEstimates', 'db', boot4.slice(dStart, dEnd + 5));
      run(Wd, async (_c, doc) => { written.push(doc); return { id: 'E2' }; }, () => 'estimates', () => 'ts', async () => {}, {});
      const newId = await Wd._duplicateEstimate('E1');
      const cp = written[0] || {};
      ok('Duplicate returns the new id and writes one copy', newId === 'E2' && written.length === 1, [newId, written.length]);
      ok('the copy carries no "Estimate sent" stamp (neither the date nor the amount)', !('signatureSentAt' in cp) && !('signatureSentCents' in cp), Object.keys(cp));
      ok('...nor any other signing state (status, envelope, signed price), as before', !('signatureStatus' in cp) && !('signatureEnvelopeId' in cp) && !('signedPrice' in cp), Object.keys(cp));
      const Log = require(path.join(ROOT, 'docs', 'pro', 'js', 'customer-estimate-log.js'));
      ok('fixture: the real sentLine prints a line for the stamped original (so an empty answer for the copy means something)', !!Log && typeof Log.sentLine === 'function' && /^Estimate sent/.test(String(Log.sentLine(Wd._estimates[0]) || '')), Log && Log.sentLine && Log.sentLine(Wd._estimates[0]));
      ok('...so the customer page prints no "Estimate sent" line for the copy', !!Log && !Log.sentLine(cp), Log && Log.sentLine && Log.sentLine(cp));
      ok('...and the original keeps its stamp (the source estimate is untouched)', Wd._estimates[0].signatureSentCents === 1234567);
    }
  });

  console.log('\n──────────────────────────────────────────────────');
  console.log(passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
