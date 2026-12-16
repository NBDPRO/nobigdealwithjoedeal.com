#!/usr/bin/env node
/**
 * tests/estimate-assign-everywhere-2026-12-10.test.js — everywhere else an
 * estimate meets a customer: the Estimates list, Assign, Duplicate, job
 * templates, the classic builder and the Text button.
 *
 * Reported live (2026-12-10): estimates not linking to customers. The builder
 * was fixed first (tests/estimate-new-is-new-2026-12-10.test.js and
 * tests/estimate-customer-link-flow-2026-12-10.test.js). This suite covers the
 * rest of the places an estimate gets, loses or moves a customer.
 *
 * Owner decisions (2026-12-10):
 *   D1  No customer: the app shows the customer with the same phone, email or
 *       address; one tap attaches; no match: one tap makes a new customer from
 *       what was typed. Never attached automatically.
 *   Defaults taken without asking, built here:
 *       the list chip has a third state (the customer is not in the list);
 *       a copy starts with no customer details; Assign carries the customer's
 *       email and phone onto the estimate; Unassign clears them and clears the
 *       old customer's job value when it came from that estimate; Assign
 *       refuses a signed or out-for-signature estimate; job templates and the
 *       classic builder use the same card as the builder.
 *
 * Behaviour: the real files run in a vm with fake Firestore helpers that record
 * every read and write in order. The customer card itself is scripted (its
 * answers are queued); the browser pass checks how it looks.
 * Every name, number and address here is invented.
 *
 * Run: node tests/estimate-assign-everywhere-2026-12-10.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clone = (x) => JSON.parse(JSON.stringify(x));

const LINK_FILE = 'docs/pro/js/estimate-customer-link.js';
const SYNC_URL = pathToFileURL(path.join(ROOT, 'docs/pro/js/estimate-lead-sync.js')).href;

// ── a small fake page ────────────────────────────────────────────────────
function makePage() {
  const byId = {};
  const el = (tag) => {
    const classes = new Set();
    const node = {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, hidden: false,
      disabled: false, children: [], parentNode: null, _on: {},
      classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }, toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; if (ch) { ch.parentNode = node; node.children.push(ch); } return ch; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener(t, fn) { (node._on[t] = node._on[t] || []).push(fn); }, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {}, setSelectionRange() {},
    };
    return node;
  };
  const document = { head: el('head'), body: el('body'), createElement: el, activeElement: null, baseURI: 'https://example.test/pro/dashboard.html',
    getElementById(id) { return byId[id] || null; }, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  const store = {};
  const localStorage = { getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const logs = [];
  const rec = (...a) => { logs.push(a.map((x) => (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch (_) { return String(x); } })())).join(' ')); };
  const win = { localStorage, sessionStorage: localStorage, document, location: { origin: 'https://example.test', pathname: '/pro/dashboard.html', hash: '', search: '', href: 'https://example.test/pro/dashboard.html' }, innerWidth: 390, addEventListener() {} };
  win.window = win;
  win.matchMedia = () => ({ matches: false });
  const sandbox = { window: win, document, localStorage, sessionStorage: localStorage, Event: function (t) { this.type = t; }, location: win.location, navigator: { userAgent: 'node' },
    console: { log: rec, warn: rec, error: rec, info: rec, debug: rec },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, URL, URLSearchParams, CSS: { escape: (s) => String(s) } };
  vm.createContext(sandbox);
  return { win, sandbox, byId, document, logs, store };
}
const runFile = (env, rel) => vm.runInContext(read(rel), env.sandbox, { filename: path.basename(rel) });

const ENGINE = [
  'docs/pro/js/estimate-config.js', 'docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js',
  'docs/pro/js/product-data.js', 'docs/pro/js/roofivent-catalog.js', 'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js', 'docs/pro/js/estimate-catalog-xactimate.js', 'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/care-plan-discount.js', 'docs/pro/js/customer-estimate-rows.js', 'docs/pro/js/estimate-finalization.js',
];

// Invented customers: L1 has an estimate (E1) that gave them their job value.
const LEADS = () => [
  { id: 'L1', firstName: 'Devon', lastName: 'Price', address: '1 Elm St, Dayton, OH 45402', email: 'devon@example.test', phone: '(513) 555-0101', primaryEstimateId: 'E1', jobValue: 12775 },
  { id: 'L2', firstName: 'Glen', lastName: 'Hartley', address: '2 Oak St, Dayton, OH 45402', email: '', phone: '513-555-0102' },
  { id: 'L3', firstName: 'Caleb', lastName: 'Ross', address: '9 Pine St, Dayton, OH 45402', email: 'caleb@example.test', phone: '513-555-0103' },
  { id: 'L4', firstName: 'Nora', lastName: 'Bare', address: '4 Ash Ct, Dayton, OH 45402', email: '', phone: '' },
];
const ESTIMATES = () => ({
  E1: { userId: 'u1', leadId: 'L1', name: 'Elm roof', owner: 'Devon Price', addr: '1 Elm St, Dayton, OH 45402', customerEmail: 'devon@example.test', customerPhone: '(513) 555-0101', grandTotal: 12775 },
  E2: { userId: 'u1', leadId: null, name: 'Walk-in roof', owner: 'Wendy Walkin', addr: '77 Other St, Dayton, OH 45402', customerEmail: 'wendy@example.test', customerPhone: '513-555-0177', grandTotal: 9000 },
  E3: { userId: 'u1', leadId: 'L1', name: 'Elm gutters', owner: 'Devon Price', addr: '1 Elm St, Dayton, OH 45402', customerEmail: 'devon@example.test', customerPhone: '(513) 555-0101', grandTotal: 3400, createdAt: 5 },
});

// The Job Templates screens (job-templates-ui.js) run on these as well.
const JT_FILES = ['docs/pro/js/job-templates-data.js', 'docs/pro/js/job-templates.js', 'docs/pro/js/invoice-pipeline.js', 'docs/pro/js/upgrade-library.js', 'docs/pro/js/upgrade-pricing.js'];
const JT_IDS = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtUIStyles', 'jtEditModal', 'jtEstName', 'jtLeadSel', 'jtRunTotal', 'jtEditCard', 'jtUpgCard', 'jtCreateErr', 'jtLeadPickerRoot'];
const K5 = 'jt_gi_k5_seamless_full';

// The classic estimator (estimates.js) with the customer module and a fake save.
function loadClassic(opts) {
  opts = opts || {};
  const els = {};
  const mk = () => ({ innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, hidden: false, disabled: false, classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} }, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {}, appendChild() {}, focus() {} });
  const document = { getElementById: (id) => (els[id] = els[id] || mk()), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: mk, body: mk() };
  const calls = [];
  const win = { document, addEventListener() {}, localStorage: { getItem: () => null, setItem() {} } };
  win.window = win;
  win.location = { href: '', hash: '' };   // "Go to customer record?" sets it, 400 ms after a save
  win.showToast = (m, t) => calls.push(['toast', m, t]);
  win._user = { uid: 'u1' };
  win._leads = LEADS().map((l) => Object.assign({ userId: 'u1' }, l)).concat([{ id: 'Lteam', firstName: 'Tina', lastName: 'Mate', address: '31 Team Way, Dayton, OH 45402', userId: 'someone-else' }]);
  win._leadsLoaded = true;
  win._archivedLeads = [];
  win._saveEstimate = async (payload) => { calls.push(['save', clone(payload)]); return 'Ecl1'; };
  win.nbdConfirm = async (m) => { calls.push(['confirm', m]); return opts.confirmAnswer === undefined ? true : opts.confirmAnswer; };
  win._saveLead = async (data) => { calls.push(['saveLead', clone(data)]); const id = 'Lnew1'; win._leads.unshift(Object.assign({ id, userId: 'u1' }, data)); return id; };
  const sb = { window: win, document, console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, Date, Math, JSON, Promise, navigator: {}, localStorage: win.localStorage, location: { hash: '', href: '' }, showToast: (m, t) => win.showToast(m, t) };
  vm.createContext(sb);
  if (!opts.noModule) vm.runInContext(read(LINK_FILE), sb, { filename: 'estimate-customer-link.js' });
  vm.runInContext(read('docs/pro/js/estimates.js'), sb, { filename: 'estimates.js' });
  const cards = [], answers = [];
  if (win.NBDEstimateCustomerLink) win.NBDEstimateCustomerLink.ask = (o) => { cards.push(o); const a = answers.shift(); return Promise.resolve(a === undefined ? (o && o.escId !== undefined ? o.escId : null) : a); };
  const set = (owner, addr) => vm.runInContext('estData = { owner: ' + JSON.stringify(owner) + ', addr: ' + JSON.stringify(addr) + ', grandTotal: 12000, sq: 30, rows: [] }; selectedTier = "good";', sb);
  return { win, sb, calls, cards, answers, set, save: () => sb.saveEstimate(), saved: () => calls.filter((c) => c[0] === 'save').map((c) => c[1]), of: (k) => calls.filter((c) => c[0] === k) };
}

// More customers, for a long book (invented).
const MANY = (n) => Array.from({ length: n }, (_, i) => ({ id: 'M' + i, firstName: 'Cust' + i, lastName: 'Book', address: (100 + i) + ' Bulk Ln, Dayton, OH 45402', email: 'c' + i + '@example.test', phone: '513-555-' + String(1000 + i) }));

// The page the Estimates list, Assign and the module live on.
function boot(opts) {
  opts = opts || {};
  const env = makePage();
  const W = env.win;
  const calls = [];       // every read, write, registry call and toast, in order
  const B = { failWrite: null, failLeadRead: false, hangEstimateRead: false, leadReadMs: 1, mounts: [] };
  ENGINE.forEach((f) => runFile(env, f));
  env.sandbox.EstimateBuilderV2 = W.EstimateBuilderV2;
  runFile(env, LINK_FILE);
  const listeners = {};
  if (opts.jt) {
    env.document.addEventListener = (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); };
    const plain = env.document.getElementById;
    env.document.getElementById = (id) => {
      const have = plain(id);
      if (have || JT_IDS.indexOf(id) === -1) return have;
      const e = env.document.createElement('div'); e.id = id; env.byId[id] = e; return e;
    };
    JT_FILES.forEach((f) => runFile(env, f));
  }
  runFile(env, 'docs/pro/js/estimate-v2-ui.js');
  if (opts.jt) runFile(env, 'docs/pro/js/job-templates-ui.js');
  env.sandbox.showToast = (m, t) => W.showToast(m, t);
  runFile(env, 'docs/pro/js/estimate-crm-ops.js');
  const L = W.NBDEstimateCustomerLink;
  L.leadSync = () => import(SYNC_URL);

  const fsStore = {};
  LEADS().forEach((l) => { const d = Object.assign({}, l); delete d.id; fsStore['leads/' + l.id] = d; });
  const ests = Object.assign(ESTIMATES(), opts.estimates || {});
  Object.keys(ests).forEach((id) => { fsStore['estimates/' + id] = ests[id]; });
  Object.keys(opts.leadDocs || {}).forEach((id) => { fsStore['leads/' + id] = opts.leadDocs[id]; });
  W.db = {};
  W._user = { uid: 'u1' };
  W.doc = (_db, ...segs) => ({ path: segs.join('/') });
  W.serverTimestamp = () => 'ts';
  W.arrayUnion = (...v) => ({ __union: v });
  W.getDoc = async (ref) => {
    calls.push(['read', ref.path]);
    await tick(1);
    if (/^leads\//.test(ref.path) && B.leadReadMs > 1) await tick(B.leadReadMs);
    if (B.hangEstimateRead && /^estimates\//.test(ref.path)) return new Promise(() => {});
    if (B.failLeadRead && /^leads\//.test(ref.path)) throw new Error('unavailable');
    const d = fsStore[ref.path];
    return { exists: () => !!d, data: () => clone(d || {}), id: ref.path.split('/').pop() };
  };
  W.updateDoc = async (ref, data) => {
    calls.push(['updateDoc', ref.path, clone(data)]);
    await tick(1);
    if (B.failWrite && B.failWrite.test(ref.path)) throw new Error('permission-denied');
    const d = fsStore[ref.path] = fsStore[ref.path] || {};
    Object.keys(data).forEach((k) => { d[k] = data[k]; });
  };
  W.showToast = (m, t) => { calls.push(['toast', m, t]); };
  W.nbdConfirm = async (m) => { calls.push(['confirm', m]); return B.confirmAnswer === undefined ? true : B.confirmAnswer; };
  W._leads = LEADS();
  W._archivedLeads = [];
  W._leadsLoaded = true;
  const reload = () => { W._estimates = Object.keys(fsStore).filter((k) => /^estimates\//.test(k)).map((k) => Object.assign({ id: k.split('/')[1] }, clone(fsStore[k]))); };
  reload();
  // The dashboard's own assign (dashboard-bootstrap.module.js _assignEstimateToLead): the
  // estimate gets the customer's id, address and name; the customer the estimate LEFT has
  // its pointer cleared and its job value left alone; then the list is read again.
  W.__NBD_CALL_REGISTRY = opts.noRegistry ? {} : {
    _assignEstimateToLead: async (id, leadId) => {
      calls.push(['registry', id, leadId || null]);
      if (B.registryFails) return false;
      const est = fsStore['estimates/' + id];
      const prev = est.leadId || null;
      const patch = { leadId: leadId || null, updatedAt: 'ts' };
      const lead = leadId ? W._leads.find((l) => l.id === leadId) || null : null;
      if (lead && lead.address) patch.addr = lead.address;
      if (lead && (lead.firstName || lead.lastName)) patch.owner = [lead.firstName, lead.lastName].filter(Boolean).join(' ');
      Object.assign(est, patch);
      calls.push(['updateDoc', 'estimates/' + id, clone(patch)]);
      if (prev && prev !== (leadId || null)) {
        const pl = fsStore['leads/' + prev];
        if (pl && pl.primaryEstimateId === id) { pl.primaryEstimateId = null; calls.push(['updateDoc', 'leads/' + prev, { primaryEstimateId: null }]); }
      }
      reload();
      return true;
    },
  };
  if (opts.deals) {
    const deals = opts.deals.map((d) => Object.assign({}, d));
    W.CloseBoard = {
      findOpenDealForEstimate: (id) => deals.find((d) => d.estimateId === id) || null,
      updateDeal: (id, up) => { calls.push(['deal', id, clone(up)]); const d = deals.find((x) => x.id === id); if (d) Object.assign(d, up); return d; },
    };
  }
  if (opts.jt) {
    W._saveEstimate = async (payload) => {
      calls.push(['saveEstimate', clone(payload)]);
      await tick(1);
      const id = 'Etpl' + (calls.filter((c) => c[0] === 'saveEstimate').length);
      fsStore['estimates/' + id] = Object.assign({ userId: 'u1' }, clone(payload));
      reload();
      return id;
    };
    W._mintPortalUrl = async (leadId) => { calls.push(['mint', leadId, 'dashboard']); return 'https://example.test/pro/portal.html?token=TOK-' + leadId; };
    if (opts.portalModule) W.CustomerPortal = { mintUrl: async (leadId) => { calls.push(['mint', leadId, 'customerPage']); return 'https://example.test/pro/portal.html?token=CP-' + leadId; } };
    W.nbdPrompt = (m, u) => { calls.push(['prompt', u]); return Promise.resolve(); };
    // The lead picker's contract (entity-resolver.js mountLeadPicker): the hidden input holds the id.
    W.EntityResolver = { mountLeadPicker(root, o) { B.mounts.push(o); o.hiddenInput.value = o.initialLead ? o.initialLead.id : ''; } };
  }
  const cards = [];       // every dialog the module asked to show
  const answers = [];     // their answers: an id, or (card) => id
  L.ask = (o) => {
    cards.push(o);
    const a = answers.shift();
    const v = typeof a === 'function' ? a(o) : (a === undefined ? (o && o.escId !== undefined ? o.escId : null) : a);
    return Promise.resolve(v);
  };
  if (!opts.noSaveLead) {
    W._saveLead = async (data) => {
      calls.push(['saveLead', clone(data)]);
      await tick(1);
      if (B.saveLeadRefuses) return null;
      const id = 'Lnew' + (W._leads.length + 1);
      W._leads.unshift(Object.assign({ id }, data));
      fsStore['leads/' + id] = Object.assign({}, data);
      return id;
    };
  }
  const click = (action, id) => (listeners.click || []).forEach((fn) => fn({ target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction: action, id: id } }) } }));
  return Object.assign(B, {
    env, W, L, V2: W.EstimateV2UI, calls, cards, answers, fs: fsStore, reload, click, listeners,
    body: () => (env.byId.jtModalBody ? env.byId.jtModalBody.innerHTML : ''),
    startTemplate: (leadId) => { if (leadId !== undefined) W.JobTemplatesUI.openPicker({ leadId }); click('quick-use', K5); click('go-preview'); },
    writes: (re) => calls.filter((c) => c[0] === 'updateDoc' && (!re || re.test(c[1]))),
    toasts: () => calls.filter((c) => c[0] === 'toast').map((c) => c[1]),
    of: (k) => calls.filter((c) => c[0] === k),
    est: (id) => fsStore['estimates/' + id],
    lead: (id) => fsStore['leads/' + id],
  });
}
// Reading a card the way a person does.
const rowsOf = (card) => (card.rows || []).filter((r) => r && r.id);
const rowId = (re) => (card) => { const r = rowsOf(card).find((x) => re.test(x.title)); return r ? r.id : 'NO-SUCH-ROW'; };
const labels = (card) => (card.rows || []).filter((r) => r && r.label).map((r) => r.label);

// A plain page for files that need only a DOM stub and window (the Estimates list).
function loadList() {
  const els = {};
  const el = () => ({ innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, hidden: false, classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} }, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {}, appendChild() {} });
  const document = { getElementById: (id) => (els[id] = els[id] || el()), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: el, body: el() };
  const win = { document, addEventListener() {}, localStorage: { getItem: () => null, setItem() {} }, showToast() {} };
  win.window = win;
  const sb = { window: win, document, console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, Date, Math, JSON, navigator: {}, localStorage: win.localStorage, location: { hash: '' } };
  vm.createContext(sb);
  vm.runInContext(read('docs/pro/js/dashboard-widgets.js'), sb, { filename: 'dashboard-widgets.js' });
  return { win, g: sb, html: () => document.getElementById('estListWrap').innerHTML };
}

// ── the builder's own Text link, in a vm (as tests/close-flow-2026-10-03.test.js) ──
function loadTextShare(opts) {
  opts = opts || {};
  const calls = [];
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, textContent: '', innerHTML: '', hidden: false, disabled: false, style: {}, value: '',
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} }, click() {} });
  const doc = { getElementById: el, querySelector: () => null, querySelectorAll: () => [], createElement: () => Object.assign(el('x'), { appendChild() {}, addEventListener() {}, setAttribute() {} }),
    addEventListener() {}, body: { appendChild() {} }, head: { appendChild() {} } };
  const win = {};
  win.window = win;
  win._user = { uid: 'u1' };
  win._leads = [];
  win.NBD_XACT_CATALOG = { find: (code) => ({ code, name: code, unit: 'SQ' }) };
  win.EstimateLogic = { resolveEstimate: () => ({ lines: [{ code: 'RFG', name: 'Shingles', quantity: 20, unit: 'SQ', lineTotal: 9000 }], subtotal: 9000, tax: 0, total: 9000 }), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculatePerSq: () => ({}),
    calculateAllTiers: () => ({ economy: { total: 9000, subtotal: 9000 }, good: { total: 11000, subtotal: 11000 }, better: { total: 13000, subtotal: 13000 }, best: { total: 15000, subtotal: 15000 }, beyond: { total: 17000, subtotal: 17000 } }) };
  win._saveEstimate = async (payload) => { calls.push(['save', { leadId: payload.leadId }]); win._editingEstimateId = null; return 'est_1'; };
  win.db = {};
  win.doc = (_d, col, id) => ({ col, id });
  win.getDoc = async (ref) => ({ exists: () => ref.id === 'est_1', data: () => ({ userId: 'u1', updatedAt: { toMillis: () => 1 } }) });
  win.CloseBoard = { createFromEstimate: (est, lead) => ({ id: 'dr_1' }), getAcceptLink: async () => 'https://example.test/deal/tok123', markShared: (id, via) => { calls.push(['marked', via]); } };
  win.showToast = (m, t) => { calls.push(['toast', m, t]); };
  win.NBDPhoneShare = { checkText: async (o) => { calls.push(['checkText', clone(o)]); return opts.textCheck || { ok: true }; } };
  const loc = { href: 'https://example.test/pro/dashboard' };
  win.location = loc;
  win.nbdConfirm = async () => true;
  const sandbox = { window: win, document: doc, navigator: {}, console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, Set, Map, Promise, setTimeout: () => 0, clearTimeout() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  vm.runInNewContext(read('docs/pro/js/estimate-v2-ui.js'), sandbox, { filename: 'estimate-v2-ui.js' });
  const T = win.EstimateV2UI._test;
  const st = T.getState();
  st.scope = [{ code: 'RFG' }]; st.measurements.rawSqft = 2000; st.mode = 'per-sq'; st.jobMode = 'cash'; st.tier = 'better';
  st.customer = Object.assign({ name: 'Pat Homeowner', address: '1 Test St, Milford, OH 45150', phone: '(513) 555-0101', email: '', leadId: 'L1' }, opts.customer || {});
  st.leadId = Object.prototype.hasOwnProperty.call(opts, 'leadId') ? opts.leadId : st.leadId;
  return { T, st, win, calls, loc, checks: () => calls.filter((c) => c[0] === 'checkText').map((c) => c[1]) };
}

// ── the real close-board.js in a vm (as tests/close-board-per-uid-storage-2026-09-18.test.js) ──
function loadCloseBoard() {
  const src = read('docs/pro/js/close-board.js').replace(/\r\n/g, '\n').replace(/\bimport\(/g, '__testImport(');
  const store = new Map();
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(String(k), String(v)); }, removeItem: (k) => { store.delete(k); }, key: (i) => Array.from(store.keys())[i] || null, get length() { return store.size; } };
  const makeEl = () => ({ innerHTML: '', textContent: '', style: {}, dataset: {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} } });
  const firestore = { doc: (db, col, id) => ({ col, id }), collection: () => ({}), where: () => ({}), query: () => ({}), setDoc: () => Promise.resolve(), deleteDoc: () => Promise.resolve(),
    getDocs: () => Promise.resolve({ empty: true, size: 0, metadata: { fromCache: false }, forEach() {} }) };
  const sandbox = { console: { log() {}, info() {}, warn() {}, error() {} }, JSON, Math, Date, Number, String, Array, Object, RegExp, Boolean, Error, Promise, Set, Map,
    isNaN, parseFloat, parseInt, encodeURIComponent, setTimeout: () => 0, clearTimeout() {}, localStorage: ls,
    document: { getElementById: () => makeEl(), createElement: makeEl, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} }, navigator: {},
    __testImport: async () => firestore };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.showToast = () => {};
  sandbox.open = () => null;
  sandbox._db = {};
  sandbox._user = { uid: 'uidA', email: 'rep@example.test', displayName: 'Rep' };
  sandbox._userClaims = { companyId: 'c1' };
  vm.runInContext(src, vm.createContext(sandbox), { filename: 'close-board.js' });
  sandbox.CloseBoard.init();
  return sandbox.CloseBoard;
}

async function main() {
  await section('0. the harness: the real module and the real builder\'s lock rule', async () => {
    const B = boot();
    ok('the module and the builder loaded', !!(B.L && B.V2 && typeof B.L.ask === 'function'));
    ok('the builder exports its signing lock for the list actions to use', typeof B.V2.lockOf === 'function'
      && B.V2.lockOf({ signatureStatus: 'signed' }) === 'signed' && B.V2.lockOf({ signatureStatus: 'sent' }) === 'out'
      && B.V2.lockOf({ signatureStatus: 'viewed' }) === 'out' && B.V2.lockOf({ signedPrice: { cents: 1 } }) === 'signed' && B.V2.lockOf({}) === null);
    ok('the module can assign', typeof B.L.assign === 'function' && typeof B.L.carryContact === 'function' && typeof B.L.pickAndAssign === 'function');
  });

  await section('1. Assign refuses a signed or out-for-signature estimate and writes nothing (SADV-09)', async () => {
    for (const [label, doc, text] of [
      ['signed', { signatureStatus: 'signed' }, /^This estimate is signed, so it stays with its customer\.$/],
      ['signed (a signed price on it)', { signedPrice: { cents: 1277500 } }, /^This estimate is signed, so it stays with its customer\.$/],
      ['out for signature (sent)', { signatureStatus: 'sent' }, /^This estimate is out for signature, so it stays with its customer for now\.$/],
      ['out for signature (viewed)', { signatureStatus: 'viewed' }, /^This estimate is out for signature, so it stays with its customer for now\.$/],
    ]) {
      const B = boot({ estimates: { E1: Object.assign({}, ESTIMATES().E1, doc) } });
      const r = await B.L.assign('E1', 'L2');
      ok(label + ': refused with its own sentence', r.ok === false && text.test(r.message), r);
      ok(label + ': nothing written, the dashboard\'s assign never called', B.writes().length === 0 && B.of('registry').length === 0, B.calls);
      const u = await B.L.assign('E1', null);
      ok(label + ': unassign is refused the same way', u.ok === false && text.test(u.message) && B.writes().length === 0 && B.of('registry').length === 0);
    }
    const D = boot({ estimates: { E1: Object.assign({}, ESTIMATES().E1, { signatureStatus: 'declined' }) } });
    const d = await D.L.assign('E1', 'L2');
    ok('a declined estimate may still move', d.ok === true && D.of('registry').length === 1, d);
    // The estimate is read again first: the list on screen may be old.
    const S = boot({});
    S.W._estimates.find((e) => e.id === 'E1').signatureStatus = undefined;
    S.fs['estimates/E1'].signatureStatus = 'sent';
    const s = await S.L.assign('E1', 'L2');
    ok('the check is made on the estimate as the server has it, not on the list on screen', s.ok === false && /out for signature/.test(s.message) && S.of('registry').length === 0, s);
  });

  await section('1b. The estimate is signed or sent for signature while a question is open: the lock is checked again before the write (B3, repair 2026-12-14)', async () => {
    const SIGNED = /^This estimate is signed, so it stays with its customer\.$/;
    const OUT = /^This estimate is out for signature, so it stays with its customer for now\.$/;
    const shared = [{ id: 'D1', estimateId: 'E1', leadId: 'L1', sentAt: '2026-12-01T10:00:00.000Z' }];
    const claim = { carrier: 'Example Mutual', number: 'CLM-TEST-0003', deductible: 1000 };

    // The homeowner-link question is open; the estimate is signed under it.
    const A = boot({ deals: shared });
    A.W.nbdConfirm = async (m) => { A.calls.push(['confirm', m]); A.fs['estimates/E1'].signatureStatus = 'signed'; return true; };
    const a = await A.L.assign('E1', 'L2');
    ok('a move: refused with the signed sentence', a && a.ok === false && SIGNED.test(a.message), a);
    ok('…nothing written, the dashboard\'s assign never called, the open deal untouched', A.writes().length === 0 && A.of('registry').length === 0 && A.of('deal').length === 0 && A.est('E1').leadId === 'L1', A.calls);

    // The same for Unassign, with the sent-for-signature wording.
    const U = boot({ deals: shared });
    U.W.nbdConfirm = async (m) => { U.calls.push(['confirm', m]); U.fs['estimates/E1'].signatureStatus = 'sent'; return true; };
    const u = await U.L.assign('E1', null);
    ok('an unassign: refused with the out-for-signature sentence', u && u.ok === false && OUT.test(u.message) && U.writes().length === 0 && U.of('registry').length === 0 && U.est('E1').leadId === 'L1', [u, U.calls]);

    // The claim question is open (Unassign with a claim); the estimate gets a signed price under it.
    const C = boot({ estimates: { E1: Object.assign({}, ESTIMATES().E1, { claim }) } });
    C.answers.push(() => { C.fs['estimates/E1'].signedPrice = { cents: 1277500 }; return 'yes'; });
    const c = await C.L.assign('E1', null);
    ok('after the claim question: refused, and the claim and customer are still there', c && c.ok === false && SIGNED.test(c.message) && C.writes().length === 0 && C.of('registry').length === 0 && same(C.est('E1').claim, claim) && C.est('E1').leadId === 'L1', [c, C.calls]);

    // Both questions, the lock lands during the second one.
    const D = boot({ deals: shared, estimates: { E1: Object.assign({}, ESTIMATES().E1, { claim }) } });
    D.confirmAnswer = true;
    D.answers.push(() => { D.fs['estimates/E1'].signatureStatus = 'viewed'; return 'yes'; });
    const d = await D.L.assign('E1', null);
    ok('with the link question and then the claim question, the last one is the one that is checked after', d && d.ok === false && OUT.test(d.message) && D.of('confirm').length === 1 && D.cards.length === 1 && D.writes().length === 0 && D.of('registry').length === 0, [d, D.calls]);

    // A status that is not a lock (declined) while a question is open does not stop it.
    const F = boot({ deals: shared });
    F.W.nbdConfirm = async (m) => { F.calls.push(['confirm', m]); F.fs['estimates/E1'].signatureStatus = 'declined'; return true; };
    const f = await F.L.assign('E1', 'L2');
    ok('declined is not a lock: the move goes through', f && f.ok === true && F.est('E1').leadId === 'L2' && F.of('registry').length === 1, f);

    // No question, no second read: an unassign with nothing to ask is still one read of the estimate.
    const N = boot();
    const n = await N.L.assign('E1', null);
    ok('with nothing to ask the estimate is read once, as before', n.ok === true && N.of('read').filter((r) => r[1] === 'estimates/E1').length === 1, N.of('read'));
  });

  await section('2. Assign puts the customer\'s email and phone on the estimate (NC-07, SAD-04)', async () => {
    const B = boot();
    const r = await B.L.assign('E2', 'L3');
    ok('assigned', r.ok === true && /^✓ Assigned to Caleb$/.test(r.message), r);
    ok('the dashboard\'s own assign ran once, for this estimate and customer', same(B.of('registry'), [['registry', 'E2', 'L3']]));
    const w = B.writes(/^estimates\/E2$/);
    const carry = w[w.length - 1];
    ok('one more small write puts the customer\'s email and phone on the estimate', w.length === 2 && same(Object.keys(carry[2]).sort(), ['customerEmail', 'customerPhone', 'updatedAt']), w);
    ok('the estimate now carries Caleb\'s details, not Wendy\'s', B.est('E2').customerEmail === 'caleb@example.test' && B.est('E2').customerPhone === '513-555-0103', B.est('E2'));
    ok('the list the page holds says the same', B.W._estimates.find((e) => e.id === 'E2').customerEmail === 'caleb@example.test');
    ok('nothing was written onto the customer\'s contact details',
      B.writes(/^leads\//).every((c) => !['email', 'phone', 'phoneDigits', 'altPhone', 'phone2', 'altEmails', 'address'].some((k) => k in c[2])), B.writes(/^leads\//));
  });

  await section('2a. A customer whose only email is a second email: Assign puts it on the estimate (D4, repair 2026-12-14)', async () => {
    // The customer page's list and the stored record both say: no main email, one second email.
    const NELL = { firstName: 'Nell', lastName: 'Oak', address: '6 Birch Way, Dayton, OH 45402', email: '', altEmails: ['Nell.Work@example.test'], phone: '' };
    const A = boot({ leadDocs: { L7: NELL } });
    A.W._leads.push(Object.assign({ id: 'L7', userId: 'u1' }, NELL));
    const a = await A.L.assign('E1', 'L7');
    ok('assigned to the customer who has only a second email', a.ok === true && A.est('E1').leadId === 'L7', a);
    ok('the estimate carries that email, not a blank and not the first customer\'s', A.est('E1').customerEmail === 'Nell.Work@example.test', A.est('E1'));
    ok('the first customer\'s phone did not ride along (this customer has none)', A.est('E1').customerPhone === '', A.est('E1'));
    // D5: the same for a customer whose only number is the match key (phoneDigits): Assign carries it, formatted.
    const PIA = { firstName: 'Pia', lastName: 'Marsh', address: '10 Ash Rd, Dayton, OH 45402', email: 'pia@example.test', phone: '', phoneDigits: '5135550107' };
    const P = boot({ leadDocs: { L10: PIA } });
    P.W._leads.push(Object.assign({ id: 'L10', userId: 'u1' }, PIA));
    const pr = await P.L.assign('E1', 'L10');
    ok('a customer with only phoneDigits: assigned, and the estimate carries that number as a phone number (not the first customer\'s, not blank)', pr.ok === true && P.est('E1').customerPhone === '(513) 555-0107' && P.est('E1').customerEmail === 'pia@example.test', P.est('E1'));
    const W = boot({ leadDocs: { L7: NELL } });
    W.W._leads.push(Object.assign({ id: 'L7', userId: 'u1' }, NELL));
    const w = await W.L.assign('E2', 'L7');
    ok('a walk-in estimate attached to them takes their second email over the one typed (the customer\'s own win)', w.ok === true && W.est('E2').customerEmail === 'Nell.Work@example.test', W.est('E2'));
  });

  await section('2b. A customer with nothing on file: typed details are kept for a new attach and cleared on a move', async () => {
    const A = boot();
    const a = await A.L.assign('E2', 'L4');
    ok('an estimate that had no customer keeps what was typed when the customer has nothing', a.ok === true && A.est('E2').customerEmail === 'wendy@example.test' && A.est('E2').customerPhone === '513-555-0177' && A.writes(/^estimates\/E2$/).length === 1, A.writes(/^estimates\//));
    const M = boot();
    const m = await M.L.assign('E1', 'L2');
    ok('moved to a customer with a phone only: the first customer\'s email is gone and the phone is the new one\'s', m.ok === true
      && M.est('E1').customerEmail === '' && M.est('E1').customerPhone === '513-555-0102', M.est('E1'));
    const N = boot();
    const n = await N.L.assign('E1', 'L4');
    ok('moved to a customer with nothing: both are cleared (the first customer\'s never ride along)', n.ok === true && N.est('E1').customerEmail === '' && N.est('E1').customerPhone === '', N.est('E1'));
    const S = boot();
    const s = await S.L.assign('E1', 'L1');
    ok('assigned again to the same customer: nothing extra to write', s.ok === true && S.writes(/^estimates\/E1$/).length === 1, S.writes(/^estimates\//));
  });

  await section('3. Unassign clears the estimate\'s contact and the old customer\'s job value that came from it (SAD-11)', async () => {
    // Devon has no other estimate here: E3 is Caleb's.
    const B = boot({ estimates: { E3: Object.assign({}, ESTIMATES().E3, { leadId: 'L3' }) } });
    const r = await B.L.assign('E1', null);
    ok('unassigned', r.ok === true && r.message === '✓ Estimate unassigned', r);
    ok('the estimate has no customer and no customer details', B.est('E1').leadId === null && B.est('E1').customerEmail === '' && B.est('E1').customerPhone === '', B.est('E1'));
    ok('the first customer\'s name and address are gone too, so a later attach cannot keep them (DS-2); a name the rep chose stays', B.est('E1').owner === '' && B.est('E1').addr === '' && B.est('E1').name === 'Elm roof', B.est('E1'));
    ok('the old customer\'s main estimate is cleared, and so is the job value that came from it', B.lead('L1').primaryEstimateId === null && B.lead('L1').jobValue === null, B.lead('L1'));
    const clear = B.writes(/^leads\/L1$/);
    ok('only those two keys were written to the old customer', clear.length >= 1 && clear.every((c) => Object.keys(c[2]).every((k) => k === 'primaryEstimateId' || k === 'jobValue')), clear);
    ok('nothing was asked', B.of('confirm').length === 0);
  });

  await section('3b. A job value the rep set is kept; another estimate of the customer takes over as the main one', async () => {
    const own = (extra) => Object.assign({}, LEADS()[0], { id: undefined }, extra);
    // The customer's value is NOT this estimate's total, and the customer has another estimate (E3).
    const K = boot({ leadDocs: { L1: own({ jobValue: 15000 }) } });
    K.confirmAnswer = false;
    const k = await K.L.assign('E1', 'L2');
    ok('another estimate of the customer is the main one now', k.ok === true && K.lead('L1').primaryEstimateId === 'E3', K.lead('L1'));
    ok('a job value that is not this estimate\'s total is left alone unless the rep says yes', K.lead('L1').jobValue === 15000 && K.of('confirm').length === 1 && /\$15,000/.test(K.of('confirm')[0][1]), [K.lead('L1'), K.of('confirm')]);
    const Y = boot({ leadDocs: { L1: own({ jobValue: 15000 }) } });
    Y.confirmAnswer = true;
    await Y.L.assign('E1', 'L2');
    ok('and a yes puts the other estimate\'s total there', Y.lead('L1').jobValue === 3400, Y.lead('L1'));
    // A browser tab (not the installed app) has no nbdConfirm: the question is still asked.
    const D = boot({ leadDocs: { L1: own({ jobValue: 15000 }) } });
    D.W.nbdConfirm = undefined;
    D.W.confirm = (m) => { D.calls.push(['confirm', m]); return true; };
    await D.L.assign('E1', 'L2');
    ok('where there is no nbdConfirm (a browser tab) the question is still asked, and a yes is honoured', D.of('confirm').length === 1 && /\$15,000/.test(D.of('confirm')[0][1]) && D.lead('L1').jobValue === 3400, [D.of('confirm'), D.lead('L1')]);
    // No other estimate: the pointer goes, the rep's number stays.
    const N = boot({ leadDocs: { L1: own({ jobValue: 15000 }) }, estimates: { E3: Object.assign({}, ESTIMATES().E3, { leadId: 'L3' }) } });
    await N.L.assign('E1', 'L2');
    ok('with no other estimate: no main estimate, and the rep\'s job value is still there', N.lead('L1').primaryEstimateId === null && N.lead('L1').jobValue === 15000 && N.of('confirm').length === 0, N.lead('L1'));
    const G = boot();
    const g = await G.L.assign('E1', 'L2');
    ok('a value that was this estimate\'s total moves to the customer\'s other estimate, with no question', g.ok === true && G.lead('L1').primaryEstimateId === 'E3' && G.lead('L1').jobValue === 3400 && G.of('confirm').length === 0, [G.lead('L1'), G.of('confirm')]);
    const O = boot({ leadDocs: { L1: own({ primaryEstimateId: 'E3', jobValue: 3400 }) } });
    await O.L.assign('E1', 'L2');
    ok('an estimate that was not the main one leaves the customer alone', O.writes(/^leads\/L1$/).length === 0, O.writes(/^leads\//));
  });

  await section('3c. Unassign leaves nothing of the old customer on the estimate (DS-2)', async () => {
    const theirs = { name: '1 Elm St, Dayton, OH 45402', claim: { carrier: 'Example Mutual', number: 'CLM-1', adjuster: 'Ada Adjuster', deductible: 1000 }, photos: [{ id: 'p1', url: 'https://example.test/p1.jpg' }] };
    const B = boot({ estimates: { E1: Object.assign({}, ESTIMATES().E1, theirs) } });
    B.answers.push('yes');   // this estimate holds a claim and a photo, so Unassign asks first (3e); the rep says yes
    const r = await B.L.assign('E1', null);
    const e = B.est('E1');
    ok('unassigned (after the one question 3e covers)', r.ok === true && e.leadId === null && B.cards.length === 1, r);
    ok('no name, address, email or phone of the old customer is left', e.owner === '' && e.addr === '' && e.customerEmail === '' && e.customerPhone === '', e);
    ok('their claim details and their photos are gone', e.claim === null && same(e.photos, []), [e.claim, e.photos]);
    ok('a name that only repeated their address is gone, so the next save names it for the new customer', e.name === '', e.name);
    const mem = B.W._estimates.find((x) => x.id === 'E1');
    ok('the list the page holds says the same', mem.owner === '' && mem.claim === null && mem.name === '', mem);
    const w = B.writes(/^estimates\/E1$/);
    ok('one small write on the estimate', w.length >= 1 && w.every((c) => Object.keys(c[2]).every((k) => ['leadId', 'updatedAt', 'owner', 'addr', 'name', 'customerEmail', 'customerPhone', 'claim', 'photos'].indexOf(k) !== -1)), w);
    // Reopened and attached to the right customer: nothing of the first one comes back.
    const again = await B.L.assign('E1', 'L3');
    ok('then assigned to the right customer: theirs alone', again.ok === true && B.est('E1').owner === 'Caleb Ross' && /9 Pine St/.test(B.est('E1').addr) && B.est('E1').customerEmail === 'caleb@example.test' && B.est('E1').claim === null, B.est('E1'));
  });

  await section('3e. Unassign asks first when it would clear claim details or photos that exist nowhere else (B1, repair 2026-12-14)', async () => {
    const claim = { carrier: 'Example Mutual', number: 'CLM-TEST-0002', adjuster: 'Ada Adjuster', dateOfLoss: '2026-11-02', deductible: 1000, acv: 8000, recoverableDepreciation: null, policyNumber: '' };
    const photo = (n) => ({ id: 'p' + n, url: 'https://example.test/p' + n + '.jpg' });
    const glen = (extra) => Object.assign({ userId: 'u1', leadId: 'L2', name: 'Oak roof', owner: 'Glen Hartley', addr: '2 Oak St, Dayton, OH 45402', customerEmail: '', customerPhone: '513-555-0102', grandTotal: 8000 }, extra);
    const boot5 = (extra, o) => boot(Object.assign({ estimates: { E5: glen(extra) } }, o || {}));
    const patchKeys = (B) => B.writes(/^estimates\/E5$/).map((c) => c[2]);

    // A claim and 3 photos: one question that names both, in plain words.
    const A = boot5({ claim, photos: [photo(1), photo(2), photo(3)] });
    A.answers.push('yes');
    const a = await A.L.assign('E5', null);
    ok('one card is shown, titled with the customer\'s first name', A.cards.length === 1 && (A.cards[0] || {}).title === 'Unassign Glen?', A.cards.map((c) => c.title));
    ok('it names exactly what will be cleared, in one sentence', (A.cards[0] || {}).body === 'This also clears the insurance claim details and 3 photos from the estimate.', (A.cards[0] || {}).body);
    ok('it has an Unassign button and a cancel, and Esc is the cancel', same(((A.cards[0] || {}).buttons || []).map((b) => b.id), ['yes', 'no']) && (A.cards[0] || {}).escId === 'no', (A.cards[0] || {}).buttons);
    ok('a yes unassigns, with the same patch as before (owner, address, email, phone, claim, photos, and a name that only repeats them)', a && a.ok === true && a.message === '✓ Estimate unassigned'
      && A.est('E5').leadId === null && A.est('E5').owner === '' && A.est('E5').addr === '' && A.est('E5').customerEmail === '' && A.est('E5').customerPhone === ''
      && A.est('E5').claim === null && same(A.est('E5').photos, []) && A.est('E5').name === 'Oak roof', [a, A.est('E5')]);

    // Cancel: nothing is written, nothing is called.
    const C = boot5({ claim, photos: [photo(1), photo(2), photo(3)] });
    C.answers.push('no');
    const c = await C.L.assign('E5', null);
    ok('a cancel writes nothing, never calls the dashboard\'s assign, and says nothing is wrong', c === null && C.writes().length === 0 && C.of('registry').length === 0 && C.of('deal').length === 0, [c, C.calls]);
    ok('the estimate is exactly as it was (customer, claim, photos)', C.est('E5').leadId === 'L2' && same(C.est('E5').claim, claim) && C.est('E5').photos.length === 3 && C.est('E5').owner === 'Glen Hartley', C.est('E5'));
    const E = boot5({ claim, photos: [photo(1)] });   // no answer queued: the card's Esc
    const e = await E.L.assign('E5', null);
    ok('Esc (or a tap outside) is a cancel too', e === null && E.cards.length === 1 && E.writes().length === 0 && E.of('registry').length === 0, [e, E.calls]);

    // The wording follows what is there.
    const onlyClaim = boot5({ claim, photos: [] });
    await onlyClaim.L.assign('E5', null);
    ok('a claim and no photos: the claim only', onlyClaim.cards.length === 1 && (onlyClaim.cards[0] || {}).body === 'This also clears the insurance claim details from the estimate.', onlyClaim.cards.map((x) => x.body));
    const onlyOne = boot5({ claim: null, photos: [photo(1)] });
    await onlyOne.L.assign('E5', null);
    ok('one photo and no claim: "1 photo"', onlyOne.cards.length === 1 && (onlyOne.cards[0] || {}).body === 'This also clears 1 photo from the estimate.', onlyOne.cards.map((x) => x.body));
    const onlyTwo = boot5({ photos: [photo(1), photo(2)] });
    await onlyTwo.L.assign('E5', null);
    ok('photos with no claim key at all: "2 photos"', onlyTwo.cards.length === 1 && (onlyTwo.cards[0] || {}).body === 'This also clears 2 photos from the estimate.', onlyTwo.cards.map((x) => x.body));
    const noName = boot5({ claim, photos: [], owner: '' });
    noName.W._leads = noName.W._leads.filter((l) => l.id !== 'L2');
    await noName.L.assign('E5', null);
    ok('a customer the page does not list and an estimate with no name: "this customer", never a blank or "undefined"', noName.cards.length === 1 && (noName.cards[0] || {}).title === 'Unassign this customer?', noName.cards.map((x) => x.title));

    // Nothing of the rep's own to lose: still one tap, no card.
    for (const [label, extra] of [
      ['no claim key and no photos key', {}],
      ['claim null and no photos', { claim: null, photos: [] }],
      ['a claim object with every field empty', { claim: { carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null, acv: null, recoverableDepreciation: null, policyNumber: '' }, photos: [] }],
    ]) {
      const N = boot5(extra);
      const n = await N.L.assign('E5', null);
      ok(label + ': unassigned in one tap, no card, no confirm', n && n.ok === true && N.cards.length === 0 && N.of('confirm').length === 0 && N.est('E5').leadId === null, [n, N.cards]);
    }

    // A move to ANOTHER customer clears the same things, so it asks the same way (G2, final review; section 3f has the whole of it). It used to
    // clear them with no question. The full blanking after a yes is unchanged: the first customer's must not stay.
    const M = boot5({ claim, photos: [photo(1), photo(2)] });
    M.answers.push('yes');
    const m = await M.L.assign('E5', 'L3');
    ok('a move to a different customer asks first (G2), and after a yes clears the claim and photos as before', m.ok === true && M.cards.length === 1 && M.est('E5').claim === null && same(M.est('E5').photos, []) && M.est('E5').owner === 'Caleb Ross', [m, M.est('E5')]);
    // And assigning an unassigned estimate to its first customer keeps its own claim (nothing is cleared, so nothing is asked).
    const K = boot5({ leadId: null, claim, photos: [photo(1)] });
    const k = await K.L.assign('E5', 'L4');
    ok('attaching a walk-in estimate asks nothing and keeps what the rep typed for the job', k.ok === true && K.cards.length === 0 && same(K.est('E5').claim, claim) && K.est('E5').photos.length === 1, [k, K.est('E5')]);

    // D2 (review 2026-12-14). The list row can show a customer the fresh read no longer has (it was unassigned on another device). The
    // estimate has no customer, so Unassign has nothing to clear: no question that promises to clear the claim and photos, and no write
    // that would blank them (carryDetails keeps what an estimate with no customer holds).
    const X = boot5({ leadId: null, claim, photos: [photo(1), photo(2)] });
    X.answers.push('yes');
    const x = await X.L.assign('E5', null);
    ok('D2: Unassign on an estimate the fresh read shows with no customer asks nothing (no card, no confirm)', X.cards.length === 0 && X.of('confirm').length === 0, [X.cards.map((c) => c.body), X.of('confirm')]);
    ok('D2: and it clears nothing: the claim and both photos are still on the estimate', same(X.est('E5').claim, claim) && X.est('E5').photos.length === 2 && X.est('E5').owner === 'Glen Hartley', X.est('E5'));
    ok('D2: it still finishes as an unassign (no customer on it, no error)', x && x.ok === true && x.message === '\u2713 Estimate unassigned' && X.est('E5').leadId == null, x);
    // The same estimate WITH a customer on the fresh read is still asked about (the control for the guard above).
    const Y = boot5({ claim, photos: [photo(1), photo(2)] });
    Y.answers.push('no');
    const y = await Y.L.assign('E5', null);
    ok('D2 (control) with a customer on the fresh read the claim and photos are still named, and a no changes nothing', y === null && Y.cards.length === 1 && /claim details and 2 photos/.test((Y.cards[0] || {}).body) && Y.est('E5').leadId === 'L2', [y, Y.cards.map((c) => c.body)]);
    // Mutation check (2026-12-14): "no customer" is any empty customer id, not only null (carryDetails reads it with `!est.leadId` too),
    // so an estimate saved with leadId '' is not asked about claim details and photos that carryDetails will not clear.
    const Z = boot5({ leadId: '', claim, photos: [photo(1), photo(2)] });
    Z.answers.push('yes');
    const z = await Z.L.assign('E5', null);
    ok('D2: Unassign on an estimate whose customer id is an empty string asks nothing, like one with no customer id', Z.cards.length === 0 && Z.of('confirm').length === 0, [Z.cards.map((c) => c.body), Z.of('confirm')]);
    ok('D2: and the claim and both photos are still on it', same(Z.est('E5').claim, claim) && Z.est('E5').photos.length === 2 && z && z.ok === true, [z, Z.est('E5')]);

    // A copy never asks: it starts blank by design (the original keeps everything).
    const D = boot5({ claim, photos: [photo(1), photo(2)] });
    D.W._duplicateEstimate = async (id) => {
      D.fs['estimates/Ecopy'] = Object.assign({}, D.fs['estimates/' + id], { leadId: null, name: 'Oak roof (copy)', userId: 'u1' });
      D.reload();
      return 'Ecopy';
    };
    await D.W.duplicateEstimateAction('E5');
    ok('Duplicate does not ask, and the copy is still blank of the first customer\'s claim and photos', D.cards.length === 0 && D.of('confirm').length === 0
      && D.fs['estimates/Ecopy'].claim === null && same(D.fs['estimates/Ecopy'].photos, []) && D.fs['estimates/Ecopy'].owner === '', D.fs['estimates/Ecopy']);
    ok('and the original keeps its claim and photos', same(D.est('E5').claim, claim) && D.est('E5').photos.length === 2, D.est('E5'));

    // A homeowner link already sent asks first; a no there ends it before the claim question.
    const deals = [{ id: 'D5', estimateId: 'E5', leadId: 'L2', sentAt: '2026-12-01T10:00:00.000Z' }];
    const S = boot5({ claim, photos: [photo(1)] }, { deals });
    S.confirmAnswer = false;
    const s = await S.L.assign('E5', null);
    ok('a no to the sent-link question stops there: the claim question is not shown', s === null && S.of('confirm').length === 1 && S.cards.length === 0 && S.writes().length === 0, [s, S.calls]);
    const T = boot5({ claim, photos: [photo(1)] }, { deals });
    T.confirmAnswer = true; T.answers.push('no');
    const t = await T.L.assign('E5', null);
    ok('a yes to the sent link and a no to the claim question writes nothing', t === null && T.of('confirm').length === 1 && T.cards.length === 1 && T.writes().length === 0 && T.of('registry').length === 0 && T.of('deal').length === 0, [t, T.calls]);
    const U = boot5({ claim, photos: [photo(1)] }, { deals });
    U.confirmAnswer = true; U.answers.push('yes');
    const u = await U.L.assign('E5', null);
    ok('a yes to both unassigns, and the open deal lets go of the customer', u && u.ok === true && U.est('E5').leadId === null && U.est('E5').claim === null && same(U.of('deal'), [['deal', 'D5', { leadId: null, customerEmail: '', customerPhone: '' }]]), [u, U.of('deal')]);

    // The estimate changes while the question is open: what the rep agreed to is no longer what would happen.
    const G = boot5({ claim: null, photos: [photo(1)] });
    G.answers.push((card) => { G.fs['estimates/E5'].claim = claim; G.fs['estimates/E5'].photos = [photo(1), photo(2), photo(3)]; return 'yes'; });
    const g = await G.L.assign('E5', null);
    ok('a claim and two more photos added while the card was open: refused in words, nothing written or unassigned', g && g.ok === false && /changed/i.test(g.message) && G.writes().length === 0 && G.of('registry').length === 0 && G.est('E5').leadId === 'L2', [g, G.calls]);
    const Q = boot5({ claim, photos: [photo(1)] });
    Q.answers.push(() => { Q.fs['estimates/E5'].claim = null; Q.fs['estimates/E5'].photos = []; return 'yes'; });
    const q = await Q.L.assign('E5', null);
    ok('what was shown is gone by the time of the yes: the unassign still goes through (nothing more is cleared than was named)', q && q.ok === true && Q.est('E5').leadId === null, q);

    // Mutation check (2026-12-14). The code lists the claim fields one by one, so each one ALONE must be enough to ask, and
    // a field that holds nothing (spaces, an empty string, a number that is not one) is nothing to lose.
    const CLAIM_ONLY = 'This also clears the insurance claim details from the estimate.';
    for (const [k, v] of [['carrier', 'Example Mutual'], ['number', 'CLM-TEST-0004'], ['adjuster', 'Ada Adjuster'], ['dateOfLoss', '2026-11-02'], ['policyNumber', 'POL-TEST-0004'], ['deductible', 1000], ['acv', 8000], ['recoverableDepreciation', 500]]) {
      const CX = boot5({ claim: { [k]: v }, photos: [] });
      CX.answers.push('no');
      const cx = await CX.L.assign('E5', null);
      ok('a claim holding only its ' + k + ' asks first, and a cancel leaves the estimate alone', cx === null && CX.cards.length === 1 && (CX.cards[0] || {}).body === CLAIM_ONLY && CX.writes().length === 0 && CX.est('E5').leadId === 'L2', [cx, CX.cards.map((c) => c.body)]);
    }
    const ZX = boot5({ claim: { deductible: 0 }, photos: [] });
    ZX.answers.push('no');
    const zx = await ZX.L.assign('E5', null);
    ok('a deductible the rep typed as 0 is a number, not a blank: it asks first', zx === null && ZX.cards.length === 1 && (ZX.cards[0] || {}).body === CLAIM_ONLY && ZX.writes().length === 0, [zx, ZX.cards.map((c) => c.body)]);
    for (const [label, extra] of [
      ['text fields that hold only spaces', { claim: { carrier: '   ', number: ' ', adjuster: '  ', dateOfLoss: ' ', policyNumber: '  ' }, photos: [] }],
      ['number fields that hold an empty string', { claim: { deductible: '', acv: '', recoverableDepreciation: '' }, photos: [] }],
      ['a photos field that is not a list (a string)', { claim: null, photos: 'abc' }],
      ['a photos field that is not a list (an object that has a length)', { claim: null, photos: { length: 3 } }],
    ]) {
      const NX = boot5(extra);
      const nx = await NX.L.assign('E5', null);
      ok(label + ': nothing to lose, unassigned in one tap with no card', nx && nx.ok === true && NX.cards.length === 0 && NX.est('E5').leadId === null, [nx, NX.cards]);
    }
    // NaN and Infinity are numbers Firestore can hold, but the test double stores JSON, so hand them over without it.
    const NaNs = boot5({ claim: null, photos: [] });
    const realGet = NaNs.W.getDoc;
    NaNs.W.getDoc = async (ref) => {
      const s = await realGet(ref);
      return ref.path !== 'estimates/E5' ? s : { exists: s.exists, id: s.id, data: () => Object.assign(s.data(), { claim: { deductible: NaN, acv: Infinity, recoverableDepreciation: -Infinity } }) };
    };
    const nanr = await NaNs.L.assign('E5', null);
    ok('number fields that are NaN or Infinity: nothing to lose, unassigned in one tap with no card', nanr && nanr.ok === true && NaNs.cards.length === 0 && NaNs.est('E5').leadId === null, [nanr, NaNs.cards]);

    // The card's words: who it names, and what the two buttons are.
    ok('the buttons are "Unassign" (the main one) and "Cancel"', same((A.cards[0] || {}).buttons, [{ id: 'yes', label: 'Unassign', primary: true }, { id: 'no', label: 'Cancel' }]), (A.cards[0] || {}).buttons);
    const biz = boot5({ claim, photos: [], owner: 'Hartley Roofing LLC' });
    biz.W._leads = biz.W._leads.map((l) => (l.id === 'L2' ? { id: 'L2', businessName: 'Harbor Roofing LLC', address: l.address, userId: 'u1' } : l));
    biz.answers.push('no');
    await biz.L.assign('E5', null);
    ok('a customer with only a business name: the title names that business', (biz.cards[0] || {}).title === 'Unassign Harbor Roofing LLC?', biz.cards.map((x) => x.title));
    const own = boot5({ claim, photos: [], owner: 'Glen Hartley' });
    own.W._leads = own.W._leads.filter((l) => l.id !== 'L2');
    own.answers.push('no');
    await own.L.assign('E5', null);
    ok('a customer the page does not list: the title names the estimate\'s own owner line', (own.cards[0] || {}).title === 'Unassign Glen Hartley?', own.cards.map((x) => x.title));

    // Each way the estimate can change under an open question is refused on its own, in the same words, and nothing is written.
    const CHANGED = 'This estimate changed while you were deciding, so nothing was changed. Try again.';
    const untouched = (X, r, msg) => !!r && r.ok === false && r.message === msg && X.writes().length === 0 && X.of('registry').length === 0 && X.of('deal').length === 0 && X.est('E5').leadId === 'L2';
    const Hc = boot5({ claim: null, photos: [photo(1)] });
    Hc.answers.push(() => { Hc.fs['estimates/E5'].claim = claim; return 'yes'; });
    ok('only a claim added while the card was open: refused in those words', untouched(Hc, await Hc.L.assign('E5', null), CHANGED), Hc.calls);
    const Jp = boot5({ claim, photos: [photo(1)] });
    Jp.answers.push(() => { Jp.fs['estimates/E5'].photos = [photo(1), photo(2)]; return 'yes'; });
    ok('only a photo added while the card was open: refused in those words', untouched(Jp, await Jp.L.assign('E5', null), CHANGED), Jp.calls);
    const Ya = boot5({ claim, photos: [photo(1)] });
    Ya.answers.push(() => { Ya.fs['estimates/E5'].leadId = 'L3'; return 'yes'; });
    const ya = await Ya.L.assign('E5', null);
    ok('given to another customer while the card was open: refused in those words, and the other change is left alone', !!ya && ya.ok === false && ya.message === CHANGED && Ya.writes().length === 0 && Ya.of('registry').length === 0 && Ya.est('E5').leadId === 'L3', [ya, Ya.calls]);
    const Zs = boot5({}, { deals });
    Zs.W.nbdConfirm = async (m) => { Zs.calls.push(['confirm', m]); Zs.fs['estimates/E5'].leadId = 'L4'; return true; };
    const zs = await Zs.L.assign('E5', 'L3');
    ok('the same under the sent-link question (nothing named): refused in those words, the open deal untouched', !!zs && zs.ok === false && zs.message === CHANGED && Zs.writes().length === 0 && Zs.of('registry').length === 0 && Zs.of('deal').length === 0 && Zs.est('E5').leadId === 'L4', [zs, Zs.calls]);
    const Xd = boot5({}, { deals });
    Xd.W.nbdConfirm = async (m) => { Xd.calls.push(['confirm', m]); delete Xd.fs['estimates/E5']; return true; };
    const xd = await Xd.L.assign('E5', 'L3');
    ok('deleted while the question was open: refused with the could-not-load sentence, nothing written', !!xd && xd.ok === false && xd.message === 'Could not load that estimate. Try again.' && Xd.writes().length === 0 && Xd.of('registry').length === 0, [xd, Xd.calls]);
    const Of = boot5({}, { deals });
    Of.W.nbdConfirm = async (m) => { Of.calls.push(['confirm', m]); Of.W.getDoc = () => { throw new Error('offline'); }; return true; };
    const of5 = await Of.L.assign('E5', 'L3');
    ok('no answer to the second read (offline): the move goes on with the first read, as the first read\'s own fallback does', !!of5 && of5.ok === true && Of.est('E5').leadId === 'L3' && Of.of('registry').length === 1, [of5, Of.calls]);
    const Rn = boot5({ claim, photos: [photo(1)] });
    Rn.answers.push(() => { Rn.fs['estimates/E5'].name = '2 Oak St, Dayton, OH 45402'; return 'yes'; });
    const rn = await Rn.L.assign('E5', null);
    ok('what is blanked is the estimate as it is when he says yes: a name that became the old address meanwhile goes too', !!rn && rn.ok === true && Rn.est('E5').leadId === null && Rn.est('E5').name === '', [rn, Rn.est('E5')]);
  });

  await section('3f. A move to a DIFFERENT customer asks first when it would clear claim details or photos, like Unassign (G2, final review)', async () => {
    // A rep fixing "Smyth" to "Smith" must not lose the carrier, the claim number, the deductible (it moves the deposit) or the picked
    // photos with one tap and no undo. Same rule as Unassign: ask only when there is something to lose, name what goes and the new customer.
    const claim = { carrier: 'Example Mutual', number: 'CLM-TEST-0006', adjuster: 'Ada Adjuster', dateOfLoss: '2026-11-02', deductible: 1000, acv: 8000, recoverableDepreciation: null, policyNumber: '' };
    const photo = (n) => ({ id: 'p' + n, url: 'https://example.test/p' + n + '.jpg' });
    const SMYTH = { firstName: 'Glen', lastName: 'Smyth', address: '2 Oak St, Dayton, OH 45402', email: '', phone: '513-555-0102' };
    const SMITH = { firstName: 'Glen', lastName: 'Smith', address: '12 Maple Ct, Dayton, OH 45402', email: 'glen.smith@example.test', phone: '513-555-0112' };
    const est6 = (extra) => Object.assign({ userId: 'u1', leadId: 'L6', name: 'Oak roof', owner: 'Glen Smyth', addr: SMYTH.address, customerEmail: '', customerPhone: SMYTH.phone, grandTotal: 8000 }, extra);
    const boot6 = (extra, o) => {
      const B = boot(Object.assign({ leadDocs: { L6: SMYTH, L8: SMITH }, estimates: { E6: est6(extra) } }, o || {}));
      B.W._leads.push(Object.assign({ id: 'L6', userId: 'u1' }, SMYTH), Object.assign({ id: 'L8', userId: 'u1' }, SMITH));
      return B;
    };
    const ASKS = 'This also clears the insurance claim details and 3 photos from the estimate.';
    const CHANGED = 'This estimate changed while you were deciding, so nothing was changed. Try again.';
    const three = [photo(1), photo(2), photo(3)];

    // A claim and 3 photos: one question, before anything is written, naming the NEW customer and what goes.
    const A = boot6({ claim, photos: three });
    let seen = null;
    A.answers.push((card) => { seen = { writes: A.writes().length, registry: A.of('registry').length, deals: A.of('deal').length }; return 'yes'; });
    const a = await A.L.assign('E6', 'L8');
    ok('G2: one card is shown, titled with the NEW customer\'s full name (two customers can share a first name)', A.cards.length === 1 && (A.cards[0] || {}).title === 'Assign to Glen Smith?', A.cards.map((c) => c.title));
    ok('G2: it names exactly what will be cleared, in the same sentence Unassign uses', (A.cards[0] || {}).body === ASKS, (A.cards[0] || {}).body);
    ok('G2: an Assign button (the main one) and a Cancel, and Esc is the Cancel', same((A.cards[0] || {}).buttons, [{ id: 'yes', label: 'Assign', primary: true }, { id: 'no', label: 'Cancel' }]) && (A.cards[0] || {}).escId === 'no', (A.cards[0] || {}).buttons);
    ok('G2: the question comes before any write, any assign call and any change to the open deal', !!seen && seen.writes === 0 && seen.registry === 0 && seen.deals === 0, seen);
    ok('G2: a yes moves it, with the full blanking as before (claim and photos gone, the new customer\'s name, address, email and phone on it)', a && a.ok === true && a.message === '✓ Assigned to Glen'
      && A.est('E6').leadId === 'L8' && A.est('E6').claim === null && same(A.est('E6').photos, []) && A.est('E6').owner === 'Glen Smith' && A.est('E6').addr === SMITH.address
      && A.est('E6').customerEmail === 'glen.smith@example.test' && A.est('E6').customerPhone === '513-555-0112' && A.est('E6').name === 'Oak roof', [a, A.est('E6')]);

    // Cancel: the estimate is exactly as it was. Nothing written, nothing called, nothing said.
    const C = boot6({ claim, photos: three });
    const before = JSON.stringify(C.est('E6')), listBefore = JSON.stringify(C.W._estimates.find((e) => e.id === 'E6'));
    C.answers.push('no');
    const c = await C.L.assign('E6', 'L8');
    ok('G2: a Cancel writes nothing, never calls the dashboard\'s assign and says nothing is wrong', c === null && C.writes().length === 0 && C.of('registry').length === 0 && C.of('deal').length === 0 && C.of('confirm').length === 0, [c, C.calls]);
    ok('G2: …and the estimate is exactly as it was (stored copy and the list the page holds)', JSON.stringify(C.est('E6')) === before && JSON.stringify(C.W._estimates.find((e) => e.id === 'E6')) === listBefore, [C.est('E6'), before]);
    ok('G2: …and the old customer was not touched', C.writes(/^leads\//).length === 0 && C.lead('L6').primaryEstimateId === undefined, C.writes(/^leads\//));
    const E = boot6({ claim, photos: [photo(1)] });   // no answer queued: Esc, or a tap outside the card
    const e = await E.L.assign('E6', 'L8');
    ok('G2: Esc (or a tap outside) is a Cancel too', e === null && E.cards.length === 1 && E.writes().length === 0 && E.of('registry').length === 0 && E.est('E6').leadId === 'L6' && E.est('E6').photos.length === 1, [e, E.calls]);

    // The words follow what is there, as for Unassign.
    const onlyClaim = boot6({ claim, photos: [] });
    await onlyClaim.L.assign('E6', 'L8');
    ok('G2: a claim and no photos: the claim only', onlyClaim.cards.length === 1 && (onlyClaim.cards[0] || {}).body === 'This also clears the insurance claim details from the estimate.', onlyClaim.cards.map((x) => x.body));
    const onePhoto = boot6({ claim: null, photos: [photo(1)] });
    await onePhoto.L.assign('E6', 'L8');
    ok('G2: one photo and no claim: "1 photo"', onePhoto.cards.length === 1 && (onePhoto.cards[0] || {}).body === 'This also clears 1 photo from the estimate.', onePhoto.cards.map((x) => x.body));
    const twoPhotos = boot6({ photos: [photo(1), photo(2)] });
    await twoPhotos.L.assign('E6', 'L8');
    ok('G2: photos and no claim key at all: "2 photos"', twoPhotos.cards.length === 1 && (twoPhotos.cards[0] || {}).body === 'This also clears 2 photos from the estimate.', twoPhotos.cards.map((x) => x.body));

    // Who the new customer is called: the name, else the address, else "this customer"; never a blank or "undefined".
    const biz = boot6({ claim, photos: [] });
    biz.W._leads.push({ id: 'L9', businessName: 'Harbor Roofing LLC', address: '4 Ash Ct, Dayton, OH 45402', userId: 'u1' });
    biz.fs['leads/L9'] = { businessName: 'Harbor Roofing LLC', address: '4 Ash Ct, Dayton, OH 45402' };
    await biz.L.assign('E6', 'L9');
    ok('G2: a customer with only a business name: the title names that business', (biz.cards[0] || {}).title === 'Assign to Harbor Roofing LLC?', biz.cards.map((x) => x.title));
    const addrOnly = boot6({ claim, photos: [] });
    addrOnly.W._leads.push({ id: 'L9', address: '4 Ash Ct, Dayton, OH 45402', userId: 'u1' });
    addrOnly.fs['leads/L9'] = { address: '4 Ash Ct, Dayton, OH 45402' };
    await addrOnly.L.assign('E6', 'L9');
    ok('G2: a customer with only an address: the title names the address', (addrOnly.cards[0] || {}).title === 'Assign to 4 Ash Ct, Dayton, OH 45402?', addrOnly.cards.map((x) => x.title));
    const bare = boot6({ claim, photos: [] });
    bare.W._leads.push({ id: 'L9', userId: 'u1' });
    bare.fs['leads/L9'] = { phone: '513-555-0119' };
    await bare.L.assign('E6', 'L9');
    ok('G2: a customer with no name and no address: "this customer"', (bare.cards[0] || {}).title === 'Assign to this customer?', bare.cards.map((x) => x.title));
    // A customer the page does not list yet (an archived one the card picked): the card hands the record over, and that is who is named.
    const ARCH = { id: 'A1', firstName: 'Erin', lastName: 'Shelved', address: '5 Fir Ln, Dayton, OH 45402', email: 'erin@example.test', phone: '513-555-0105', archived: true };
    const arch = boot6({ claim, photos: three });
    arch.answers.push('yes');
    const ar = await arch.L.assign('E6', 'A1', { customer: ARCH });
    ok('G2: a customer handed over by the card (archived, not in the list): named in the question, and the move goes through on a yes', arch.cards.length === 1 && (arch.cards[0] || {}).title === 'Assign to Erin Shelved?' && ar && ar.ok === true && arch.est('E6').leadId === 'A1' && arch.est('E6').claim === null, [arch.cards.map((x) => x.title), ar]);

    // Nothing of the rep's own to lose: still one tap, no card, no confirm.
    for (const [label, extra] of [
      ['no claim key and no photos key', {}],
      ['claim null and no photos', { claim: null, photos: [] }],
      ['a claim object with every field empty', { claim: { carrier: '', number: '', adjuster: '', dateOfLoss: '', deductible: null, acv: null, recoverableDepreciation: null, policyNumber: '' }, photos: [] }],
      ['claim fields that hold only spaces, or an empty string', { claim: { carrier: '   ', number: ' ', deductible: '', acv: '' }, photos: [] }],
      ['a photos field that is not a list', { claim: null, photos: 'abc' }],
    ]) {
      const N = boot6(extra);
      const n = await N.L.assign('E6', 'L8');
      ok('G2: ' + label + ': moved in one tap, no card, no confirm', n && n.ok === true && N.cards.length === 0 && N.of('confirm').length === 0 && N.est('E6').leadId === 'L8' && N.est('E6').owner === 'Glen Smith', [n, N.cards]);
    }
    // A deductible the rep typed as 0 is a number, not a blank; any single claim field is enough to ask (the same helper Unassign uses).
    for (const [k, v] of [['carrier', 'Example Mutual'], ['deductible', 0], ['acv', 8000], ['policyNumber', 'POL-TEST-0006']]) {
      const CX = boot6({ claim: { [k]: v }, photos: [] });
      CX.answers.push('no');
      const cx = await CX.L.assign('E6', 'L8');
      ok('G2: a claim holding only its ' + k + ' asks first, and a Cancel leaves the estimate alone', cx === null && CX.cards.length === 1 && (CX.cards[0] || {}).body === 'This also clears the insurance claim details from the estimate.' && CX.writes().length === 0 && CX.est('E6').leadId === 'L6', [cx, CX.cards.map((x) => x.body)]);
    }

    // Nothing is cleared, so nothing is asked: the same customer again, or an estimate that had no customer.
    const same6 = boot6({ claim, photos: three });
    const s6 = await same6.L.assign('E6', 'L6');
    ok('G2: assigning to the customer it already has asks nothing and keeps the claim and photos', s6.ok === true && same6.cards.length === 0 && same(same6.est('E6').claim, claim) && same6.est('E6').photos.length === 3, [s6, same6.est('E6')]);
    for (const lead of [null, '']) {
      const K = boot6({ leadId: lead, claim, photos: three });
      const k = await K.L.assign('E6', 'L8');
      ok('G2: a walk-in estimate (customer id ' + JSON.stringify(lead) + ') attached to a customer asks nothing and keeps what the rep typed for the job', k.ok === true && K.cards.length === 0 && same(K.est('E6').claim, claim) && K.est('E6').photos.length === 3, [k, K.est('E6')]);
    }

    // A customer that is not there, or cannot be read: the usual refusal, and no question that would end in a refusal.
    const gone = boot6({ claim, photos: three }, { leadDocs: { L6: SMYTH, L8: SMITH, L9: { firstName: 'Dana', lastName: 'Gone', deleted: true } } });
    const g = await gone.L.assign('E6', 'L9');
    ok('G2: a deleted customer: refused in the usual words, no card, nothing written', g.ok === false && /Could not find that customer/.test(g.message) && gone.cards.length === 0 && gone.writes().length === 0 && gone.of('registry').length === 0, [g, gone.cards.length]);
    const none = boot6({ claim, photos: three });
    const nn = await none.L.assign('E6', 'NOPE');
    ok('G2: a customer id with no record: refused in the usual words, no card', nn.ok === false && /Could not find that customer/.test(nn.message) && none.cards.length === 0 && none.writes().length === 0, nn);
    const unk = boot6({ claim, photos: three });
    unk.failLeadRead = true;
    const uk = await unk.L.assign('E6', 'Lfar');
    ok('G2: a customer that cannot be read: refused in the usual words, no card', uk.ok === false && /Could not load that customer/.test(uk.message) && unk.cards.length === 0 && unk.writes().length === 0 && unk.of('registry').length === 0, uk);

    // The question stays open as long as the rep takes; the customer can be deleted meanwhile (another device, a teammate). Final review: the
    // estimate must not end up on a dead record with its claim and photos already cleared. Archived meanwhile is allowed, as it is before the question.
    const gw = boot6({ claim, photos: three });
    gw.answers.push(() => { gw.fs['leads/L8'] = Object.assign({}, SMITH, { deleted: true }); return 'yes'; });   // a copy: the fixtures are shared by every boot
    const gwr = await gw.L.assign('E6', 'L8');
    ok('G4: the customer deleted while the question was open: refused in the usual words, nothing written, the dashboard\'s assign never called', gwr && gwr.ok === false && /Could not find that customer/.test(gwr.message) && gw.writes().length === 0 && gw.of('registry').length === 0 && gw.of('deal').length === 0, [gwr, gw.writes()]);
    ok('G4: …and the estimate is as it was: still on the old customer, with its claim and 3 photos', gw.est('E6').leadId === 'L6' && !!gw.est('E6').claim && gw.est('E6').photos.length === 3 && gw.est('E6').owner === 'Glen Smyth', gw.est('E6'));
    // A customer removed outright (not just flagged deleted) is not caught here: the app answers a permanent delete with a refusal, which reads as
    // "could not be read" (no signal), and a customer the card just made or handed over may not be readable yet. Known limitation (vault note).
    const gw3 = boot6({ claim, photos: three });
    gw3.answers.push(() => { gw3.fs['leads/L8'] = Object.assign({}, SMITH, { archived: true }); return 'yes'; });
    const gwr3 = await gw3.L.assign('E6', 'L8');
    ok('G4: control: archived while the question was open is still assigned, as an archived customer is before it', gwr3 && gwr3.ok === true && gw3.est('E6').leadId === 'L8', [gwr3, gw3.est('E6')]);
    const gw4 = boot6({ claim, photos: three });
    gw4.answers.push('yes');
    const gwr4 = await gw4.L.assign('E6', 'L8');
    ok('G4: control: the customer untouched while the question was open: assigned, one read of the customer after the question', gwr4 && gwr4.ok === true && gw4.est('E6').leadId === 'L8', [gwr4, gw4.est('E6')]);
    const gw5 = boot6({ claim, photos: three });
    gw5.answers.push(() => { gw5.failLeadRead = true; return 'yes'; });
    const gwr5 = await gw5.L.assign('E6', 'L8');
    ok('G4: control: the customer cannot be read after the question (no signal): not taken for deleted, so it is not refused as "could not find"', !(gwr5 && /Could not find that customer/.test(gwr5.message || '')), gwr5);

    // A signed or out-for-signature estimate is refused before any question.
    for (const [label, doc, text] of [['signed', { signatureStatus: 'signed' }, /^This estimate is signed, so it stays with its customer\.$/], ['out for signature', { signatureStatus: 'sent' }, /^This estimate is out for signature, so it stays with its customer for now\.$/]]) {
      const L = boot6(Object.assign({ claim, photos: three }, doc));
      L.answers.push('yes');
      const l = await L.L.assign('E6', 'L8');
      ok('G2: ' + label + ' with claim and photos: refused in its own sentence BEFORE any question, nothing written', l.ok === false && text.test(l.message) && L.cards.length === 0 && L.of('confirm').length === 0 && L.writes().length === 0 && L.of('registry').length === 0 && L.est('E6').leadId === 'L6', [l, L.cards.length]);
    }

    // The question stayed open as long as the rep took. The estimate is read again (the same re-read Unassign uses) and nothing is written
    // if it was signed, moved, or gained more to lose meanwhile.
    const untouched = (X, r, msg) => !!r && r.ok === false && r.message === msg && X.writes().length === 0 && X.of('registry').length === 0 && X.of('deal').length === 0 && X.est('E6').leadId === X.__expect;
    const Hc = boot6({ claim: null, photos: [photo(1)] }); Hc.__expect = 'L6';
    Hc.answers.push(() => { Hc.fs['estimates/E6'].claim = claim; return 'yes'; });
    ok('G2: a claim added while the card was open: refused in words, nothing written', untouched(Hc, await Hc.L.assign('E6', 'L8'), CHANGED), Hc.calls);
    const Jp = boot6({ claim, photos: [photo(1)] }); Jp.__expect = 'L6';
    Jp.answers.push(() => { Jp.fs['estimates/E6'].photos = [photo(1), photo(2)]; return 'yes'; });
    ok('G2: a photo added while the card was open: refused in words, nothing written', untouched(Jp, await Jp.L.assign('E6', 'L8'), CHANGED), Jp.calls);
    const Ya = boot6({ claim, photos: [photo(1)] }); Ya.__expect = 'L3';
    Ya.answers.push(() => { Ya.fs['estimates/E6'].leadId = 'L3'; return 'yes'; });
    ok('G2: given to another customer while the card was open: refused in words, the other change left alone', untouched(Ya, await Ya.L.assign('E6', 'L8'), CHANGED), Ya.calls);
    const Sg = boot6({ claim, photos: [photo(1)] }); Sg.__expect = 'L6';
    Sg.answers.push(() => { Sg.fs['estimates/E6'].signatureStatus = 'signed'; return 'yes'; });
    ok('G2: signed while the card was open: refused with the signed sentence, nothing written', untouched(Sg, await Sg.L.assign('E6', 'L8'), 'This estimate is signed, so it stays with its customer.'), Sg.calls);
    const Ou = boot6({ claim, photos: [photo(1)] }); Ou.__expect = 'L6';
    Ou.answers.push(() => { Ou.fs['estimates/E6'].signatureStatus = 'sent'; return 'yes'; });
    ok('G2: sent for signature while the card was open: refused with that sentence, nothing written', untouched(Ou, await Ou.L.assign('E6', 'L8'), 'This estimate is out for signature, so it stays with its customer for now.'), Ou.calls);
    const Gone = boot6({ claim, photos: [photo(1)] });
    Gone.answers.push(() => { delete Gone.fs['estimates/E6']; return 'yes'; });
    const gn = await Gone.L.assign('E6', 'L8');
    ok('G2: deleted while the card was open: refused with the could-not-load sentence, nothing written', !!gn && gn.ok === false && gn.message === 'Could not load that estimate. Try again.' && Gone.writes().length === 0 && Gone.of('registry').length === 0, [gn, Gone.calls]);
    const Less = boot6({ claim, photos: [photo(1)] });
    Less.answers.push(() => { Less.fs['estimates/E6'].claim = null; Less.fs['estimates/E6'].photos = []; return 'yes'; });
    const ls = await Less.L.assign('E6', 'L8');
    ok('G2: what was shown is gone by the time of the yes: the move still goes through (nothing more is cleared than was named)', !!ls && ls.ok === true && Less.est('E6').leadId === 'L8', ls);
    const Off = boot6({ claim, photos: [photo(1)] });
    Off.answers.push(() => { Off.W.getDoc = () => { throw new Error('offline'); }; return 'yes'; });
    const of6 = await Off.L.assign('E6', 'L8');
    ok('G2: no answer to the second read (offline): the move goes on with the first read, as Unassign does', !!of6 && of6.ok === true && Off.est('E6').leadId === 'L8' && Off.of('registry').length === 1, [of6, Off.calls]);
    const Rn = boot6({ claim, photos: [photo(1)] });
    Rn.answers.push(() => { Rn.fs['estimates/E6'].name = '2 Oak St, Dayton, OH 45402'; return 'yes'; });
    const rn = await Rn.L.assign('E6', 'L8');
    ok('G2: what is blanked is the estimate as it is when he says yes: a name that became the old address meanwhile goes too', !!rn && rn.ok === true && Rn.est('E6').leadId === 'L8' && Rn.est('E6').name === '', [rn, Rn.est('E6')]);

    // A homeowner link already sent asks first; its no ends it before the claim question; a yes to both moves it, and the open deal follows.
    const deals = [{ id: 'D6', estimateId: 'E6', leadId: 'L6', sentAt: '2026-12-01T10:00:00.000Z' }];
    const Dn = boot6({ claim, photos: [photo(1)] }, { deals });
    Dn.confirmAnswer = false;
    const dn = await Dn.L.assign('E6', 'L8');
    ok('G2: a no to the sent-link question stops there: the claim question is not shown', dn === null && Dn.of('confirm').length === 1 && Dn.cards.length === 0 && Dn.writes().length === 0 && Dn.of('registry').length === 0, [dn, Dn.calls]);
    const Dy = boot6({ claim, photos: [photo(1)] }, { deals });
    Dy.confirmAnswer = true; Dy.answers.push('no');
    const dy = await Dy.L.assign('E6', 'L8');
    ok('G2: a yes to the sent link and a Cancel to the claim question writes nothing and leaves the open deal alone', dy === null && Dy.of('confirm').length === 1 && Dy.cards.length === 1 && Dy.writes().length === 0 && Dy.of('registry').length === 0 && Dy.of('deal').length === 0 && Dy.est('E6').leadId === 'L6', [dy, Dy.calls]);
    const Db = boot6({ claim, photos: [photo(1)] }, { deals });
    Db.confirmAnswer = true; Db.answers.push('yes');
    const db = await Db.L.assign('E6', 'L8');
    ok('G2: a yes to both moves it, and the open deal follows the new customer', db && db.ok === true && Db.est('E6').leadId === 'L8' && Db.est('E6').claim === null && same(Db.of('deal'), [['deal', 'D6', { leadId: 'L8' }]]), [db, Db.of('deal')]);

    // Both entry points behave the same: the Estimates list's Assign (and the preview's) call assignEstimateAction; it opens the picker, then asks.
    const Lst = boot6({ claim, photos: three });
    Lst.answers.push('c:L8', 'yes');
    await Lst.W.assignEstimateAction('E6');
    ok('G2: from the Estimates list: the picker, then the same question, then a yes moves it and says who', Lst.cards.length === 2 && (Lst.cards[1] || {}).title === 'Assign to Glen Smith?' && (Lst.cards[1] || {}).body === ASKS
      && Lst.est('E6').leadId === 'L8' && Lst.est('E6').claim === null && same(Lst.toasts(), ['✓ Assigned to Glen']) && Lst.of('toast')[0][2] === 'success', [Lst.cards.map((x) => x.title), Lst.toasts()]);
    const Lc = boot6({ claim, photos: three });
    const lcBefore = JSON.stringify(Lc.est('E6'));
    Lc.answers.push('c:L8', 'no');
    await Lc.W.assignEstimateAction('E6');
    ok('G2: from the Estimates list: a Cancel at the question leaves the estimate exactly as it was, with nothing written and nothing said', Lc.cards.length === 2 && JSON.stringify(Lc.est('E6')) === lcBefore && Lc.writes().length === 0 && Lc.of('registry').length === 0 && Lc.toasts().length === 0, [Lc.cards.length, Lc.toasts(), Lc.calls]);
    const Ln = boot6({});
    Ln.answers.push('c:L8');
    await Ln.W.assignEstimateAction('E6');
    ok('G2: from the Estimates list: with no claim and no photos the move is one tap after the picker (no second card)', Ln.cards.length === 1 && Ln.est('E6').leadId === 'L8' && same(Ln.toasts(), ['✓ Assigned to Glen']), [Ln.cards.length, Ln.toasts()]);
    const Lp = boot6({ claim, photos: three });
    Lp.answers.push('c:L8', 'yes');
    const lp = await Lp.L.pickAndAssign('E6', Lp.W._estimates.find((e) => e.id === 'E6'));
    ok('G2: pickAndAssign (the one every list and screen calls) asks the same and answers the same result as assign', Lp.cards.length === 2 && (Lp.cards[1] || {}).title === 'Assign to Glen Smith?' && lp && lp.ok === true && lp.message === '✓ Assigned to Glen', [Lp.cards.map((x) => x.title), lp]);
    // Unassign is still asked the old way.
    const Un = boot6({ claim, photos: three });
    Un.answers.push('no');
    await Un.L.assign('E6', null);
    ok('G2 (control): Unassign still asks with its own title and button', Un.cards.length === 1 && (Un.cards[0] || {}).title === 'Unassign Glen?' && same((Un.cards[0] || {}).buttons, [{ id: 'yes', label: 'Unassign', primary: true }, { id: 'no', label: 'Cancel' }]), Un.cards.map((x) => x.title));
  });

  await section('3d. Assign puts the card\'s customer on the estimate even when the dashboard\'s list does not hold them (DS-3)', async () => {
    const ARCH = { id: 'A1', firstName: 'Erin', lastName: 'Shelved', address: '5 Fir Ln, Dayton, OH 45402', email: 'erin@example.test', phone: '513-555-0105', archived: true };
    const claim = { carrier: 'Example Mutual', number: 'CLM-1', deductible: 1000 };
    const A = boot({ estimates: { E1: Object.assign({}, ESTIMATES().E1, { claim, photos: [{ id: 'p1', url: 'u' }], name: 'Devon Price estimate' }) } });
    A.answers.push('yes');   // this estimate holds a claim and a photo, so a move asks first (3f, G2); the rep says yes
    const r = await A.L.assign('E1', 'A1', { customer: ARCH });
    const e = A.est('E1');
    ok('an archived customer: assigned (after the one question 3f covers)', r.ok === true && e.leadId === 'A1' && A.cards.length === 1, r);
    ok('their name, address, email and phone are on the estimate, not the old customer\'s', e.owner === 'Erin Shelved' && e.addr === '5 Fir Ln, Dayton, OH 45402' && e.customerEmail === 'erin@example.test' && e.customerPhone === '513-555-0105', e);
    ok('none of the first customer\'s claim details, photos or name', e.claim === null && same(e.photos, []) && e.name === '', e);

    const N = boot({ estimates: { E1: Object.assign({}, ESTIMATES().E1) } });
    N.W._leads.push({ id: 'Z1', firstName: 'Zed', lastName: 'NoAddress', email: 'zed@example.test', phone: '' });
    N.fs['leads/Z1'] = { firstName: 'Zed', lastName: 'NoAddress', email: 'zed@example.test', phone: '' };
    await N.L.assign('E1', 'Z1');
    ok('a customer with no address: the first customer\'s address does not stay', N.est('E1').owner === 'Zed NoAddress' && N.est('E1').addr === '', N.est('E1'));

    const O = boot();
    const only = { id: 'N1', name: 'Caleb Ross', street: '9 Pine St', city: 'Dayton', state: 'OH', zip: '45402', email: 'caleb@example.test' };
    await O.L.assign('E1', 'N1', { customer: only });
    ok('a record kept as one name and a street, city, state and zip: both come across', O.est('E1').owner === 'Caleb Ross' && O.est('E1').addr === '9 Pine St, Dayton, OH 45402', O.est('E1'));

    const W = boot();
    const walk = await W.L.assign('E2', 'L4');
    ok('an estimate that had no customer keeps its typed address where the customer has none of their own to give', walk.ok === true && W.est('E2').owner === 'Nora Bare' && /4 Ash Ct/.test(W.est('E2').addr), W.est('E2'));
    const P = boot({ estimates: { E2: Object.assign({}, ESTIMATES().E2, { claim, photos: [{ id: 'p', url: 'u' }] }) } });
    await P.L.assign('E2', 'L4');
    ok('and keeps its own claim details and photos (they were typed for this job)', same(P.est('E2').claim, claim) && P.est('E2').photos.length === 1, P.est('E2'));
  });

  await section('8b. A copy for another house starts without the first customer\'s claim details, photos and name (F3, DS-1)', async () => {
    const claim = { carrier: 'Example Mutual', number: 'CLM-TEST-0001', adjuster: 'Ada Adjuster', policyNumber: 'POL-TEST-77', deductible: 1000 };
    const photos = [{ id: 'p1', url: 'https://example.test/p1.jpg' }];
    const run = async (name) => {
      const B = boot({ estimates: { E1: Object.assign({}, ESTIMATES().E1, { name, claim, photos }) } });
      B.W._duplicateEstimate = async (id) => {
        const src = B.fs['estimates/' + id];
        B.fs['estimates/Ecopy'] = Object.assign({}, src, { leadId: null, name: src.name + ' (copy)', userId: 'u1' });
        B.reload();
        return 'Ecopy';
      };
      await B.W.duplicateEstimateAction('E1');
      return B;
    };
    const A = await run('1 Elm St, Dayton, OH 45402');
    const c = A.fs['estimates/Ecopy'];
    ok('no claim details and no photos on the copy', c.claim === null && same(c.photos, []), [c.claim, c.photos]);
    ok('a name that is the first customer\'s address is gone', c.name === '', c.name);
    ok('the original keeps all of it', A.est('E1').claim.number === 'CLM-TEST-0001' && A.est('E1').photos.length === 1 && A.est('E1').name === '1 Elm St, Dayton, OH 45402', A.est('E1'));
    const K = await run('Full tear-off');
    ok('a name the rep chose stays, with (copy)', K.fs['estimates/Ecopy'].name === 'Full tear-off (copy)', K.fs['estimates/Ecopy'].name);
    ok('the copy is saved as one write', K.writes(/^estimates\/Ecopy$/).length === 1 && A.writes(/^estimates\/Ecopy$/).length === 1);
  });

  await section('4. The open deal for the estimate gets the customer (V-05)', async () => {
    const B = boot({ deals: [{ id: 'D1', estimateId: 'E2', leadId: null }] });
    await B.L.assign('E2', 'L3');
    ok('the deal made before the estimate had a customer now has one', same(B.of('deal'), [['deal', 'D1', { leadId: 'L3' }]]), B.of('deal'));
    const C = boot({ deals: [{ id: 'D1', estimateId: 'E2', leadId: 'L3' }] });
    await C.L.assign('E2', 'L3');
    ok('a deal that already has that customer is not written again', C.of('deal').length === 0);
    const N = boot();
    const r = await N.L.assign('E2', 'L3');
    ok('with the Close Board not loaded the assign still works', r.ok === true && N.of('deal').length === 0);
    const U = boot({ deals: [{ id: 'D1', estimateId: 'E1', leadId: 'L1', customerEmail: 'devon@example.test', customerPhone: '(513) 555-0101' }] });
    await U.L.assign('E1', null);
    ok('unassigning takes the customer off the open deal too, so a send without a customer does not go to the first one (DS-4)',
      same(U.of('deal'), [['deal', 'D1', { leadId: null, customerEmail: '', customerPhone: '' }]]) && U.of('confirm').length === 0, [U.of('deal'), U.of('confirm')]);
  });

  await section('4b. A homeowner link that was already shared stays with the customer it was made for: ask before moving (DS-4)', async () => {
    const shared = (leadId) => [{ id: 'D1', estimateId: 'E1', leadId, sentAt: '2026-12-01T10:00:00.000Z' }];
    const B = boot({ deals: shared('L1') });
    B.confirmAnswer = false;
    const no = await B.L.assign('E1', 'L2');
    ok('moving it asks first, in plain words', B.of('confirm').length === 1 && /^A homeowner link for this estimate was already sent\. If you move the estimate, that link stays with the first customer\. Move it anyway\?$/.test(B.of('confirm')[0][1]), B.of('confirm'));
    ok('a no moves nothing and says nothing is wrong', no === null && B.of('registry').length === 0 && B.writes().length === 0 && B.of('deal').length === 0 && B.est('E1').leadId === 'L1', [no, B.calls]);
    B.confirmAnswer = true;
    const yes = await B.L.assign('E1', 'L2');
    ok('a yes moves it, and the open deal follows', yes.ok === true && B.est('E1').leadId === 'L2' && same(B.of('deal'), [['deal', 'D1', { leadId: 'L2' }]]), [yes, B.of('deal')]);
    const U = boot({ deals: shared('L1') });
    U.confirmAnswer = false;
    const un = await U.L.assign('E1', null);
    ok('unassigning asks the same, and a no leaves everything', un === null && U.of('confirm').length === 1 && U.of('registry').length === 0 && U.writes().length === 0, [un, U.calls]);
    const S = boot({ deals: shared('L1') });
    S.confirmAnswer = false;
    const same1 = await S.L.assign('E1', 'L1');
    ok('assigning to the customer it already has asks nothing', same1.ok === true && S.of('confirm').length === 0);
    const O = boot({ deals: shared(null) });
    O.confirmAnswer = false;
    const orphan = await O.L.assign('E1', 'L2');
    ok('a link sent when the estimate had no customer asks too (it stays unattached)', orphan === null && O.of('confirm').length === 1 && O.of('registry').length === 0, orphan);
    const V = boot({ deals: [{ id: 'D1', estimateId: 'E1', leadId: 'L1' }] });
    V.confirmAnswer = false;
    const free = await V.L.assign('E1', 'L2');
    ok('a deal nobody has been sent is moved with no question', free.ok === true && V.of('confirm').length === 0 && same(V.of('deal'), [['deal', 'D1', { leadId: 'L2' }]]), [free, V.of('deal')]);
    const N = boot();
    N.confirmAnswer = false;
    const none = await N.L.assign('E1', 'L2');
    ok('with the Close Board not loaded there is nothing to ask about', none.ok === true && N.of('confirm').length === 0);
    const D = boot({ deals: shared('L1') });
    D.W.nbdConfirm = undefined;
    D.W.confirm = (m) => { D.calls.push(['confirm', m]); return false; };
    const nat = await D.L.assign('E1', 'L2');
    ok('in a browser tab (no nbdConfirm) the question is still asked, and honoured', nat === null && D.of('confirm').length === 1 && D.of('registry').length === 0, nat);
  });

  await section('5. Failures are said in words, and a missing customer stops before anything is written', async () => {
    const B = boot();
    const r = await B.L.assign('E2', 'NOPE');
    ok('a customer that does not exist is refused, nothing written', r.ok === false && /Could not find that customer/.test(r.message) && B.writes().length === 0 && B.of('registry').length === 0, r);
    const D = boot({ leadDocs: { L9: { firstName: 'Dana', lastName: 'Gone', deleted: true } } });
    const d = await D.L.assign('E2', 'L9');
    ok('a deleted customer is refused too', d.ok === false && /Could not find that customer/.test(d.message) && D.of('registry').length === 0, d);
    const U = boot();
    U.failLeadRead = true;
    const u = await U.L.assign('E2', 'Lfar');
    ok('a customer that cannot be read is not guessed at', u.ok === false && U.of('registry').length === 0, u);
    const F = boot();
    F.registryFails = true;
    const f = await F.L.assign('E2', 'L3');
    ok('when the dashboard\'s assign fails, the old words and no further writes', f.ok === false && f.message === 'Failed to assign' && F.writes().length === 0, f);
    const G = boot();
    G.registryFails = true;
    ok('…and for unassign', (await G.L.assign('E1', null)).message === 'Failed to unassign');
    const C = boot();
    C.failWrite = /^estimates\//;
    // The dashboard's assign is a stand-in that does not go through updateDoc failures; the extra contact write does.
    const c = await C.L.assign('E2', 'L3');
    ok('the assign worked but the details were not copied: it says so and tells him what to do', c.ok === true && /^Assigned, but the customer's email and phone were not copied to the estimate\. Open the estimate and save it\.$/.test(c.message), c);
    const V = boot();
    V.failWrite = /^estimates\//;
    const v = await V.L.assign('E1', null);
    ok('unassigned but the details stayed: it says so', v.ok === true && /^Unassigned, but the old customer's email and phone are still on the estimate\. Open the estimate and clear them\.$/.test(v.message), v);
    const P = boot({ noRegistry: true });
    const p = await P.L.assign('E2', 'L3');
    ok('on a page without the dashboard\'s assign (the customer page) the old words, nothing written', p.ok === false && /^Assign not available on this page/.test(p.message) && P.writes().length === 0, p);
  });

  await section('6. The list chip tells the truth about a customer it cannot show (SAD-08, V-6)', async () => {
    const draw = (loaded, extra) => {
      const pg = loadList();
      pg.win._user = { uid: 'u1' }; pg.win._userClaims = {};
      pg.win._leads = [{ id: 'L1', firstName: 'Devon', lastName: 'Price', address: '1 Elm St' }];
      pg.win._archivedLeads = [{ id: 'La', firstName: 'Ada', lastName: 'Old', address: '5 Old Rd', archived: true }];
      pg.win._leadsLoaded = loaded;
      pg.g.renderEstimatesList([{ id: 'e1', name: 'One', grandTotal: 1000, leadId: 'L1' }, { id: 'e2', name: 'Two', grandTotal: 1000, leadId: 'Lgone' },
        { id: 'e3', name: 'Three', grandTotal: 1000, leadId: 'La' }, { id: 'e4', name: 'Four', grandTotal: 1000 }].concat(extra || []));
      return pg.html().match(/<span class="est-lead-chip[^>]*>[^<]*<\/span>/g) || [];
    };
    const chips = draw(true);
    const by = (re) => chips.filter((c) => re.test(c));
    ok('a customer in the list: the same chip as before, tap opens the customer', by(/Devon Price/).length === 1 && /data-act="open-lead" data-lead="L1"/.test(by(/Devon Price/)[0]), chips);
    ok('no customer: still "Unassigned", and a tap still opens Assign', by(/Unassigned/).length === 1 && /data-act="assign"/.test(by(/Unassigned/)[0]), chips);
    ok('a customer who is not in the list is NOT called "Unassigned"', by(/Customer not in your list/).length === 1, chips);
    ok('an archived customer is named as archived', by(/Customer archived/).length === 1, chips);
    ok('those two chips do nothing when tapped (no action on them)', by(/Customer (archived|not in your list)/).every((c) => !/data-act/.test(c)), by(/Customer (archived|not in your list)/));
    ok('four estimates, four chips', chips.length === 4, chips);
    const loading = draw(false);
    ok('while the customers are still loading it says so, and nothing is called missing', loading.filter((c) => /Loading customer/.test(c)).length === 2
      && loading.filter((c) => /not in your list/.test(c)).length === 0 && loading.filter((c) => /Customer archived/.test(c)).length === 0, loading);
    ok('a customer already in the list shows at once, even while it loads', loading.filter((c) => /Devon Price/.test(c)).length === 1);
  });

  await section('7. The Assign card: any customer, a new one from the estimate, or Unassign (NC-06, SADV-08)', async () => {
    const A = boot();
    A.W._leads = LEADS().concat(MANY(236));
    await A.W.assignEstimateAction('E2');
    const card = A.cards[0] || { rows: [], search: { onQuery: () => [] } };
    const custRows = rowsOf(card).filter((r) => /^c:/.test(r.id));
    ok('the card opened (no more "No customers available" stop) and nothing was written by opening it', !!card && A.writes().length === 0 && A.of('saveLead').length === 0 && A.of('registry').length === 0);
    ok('a long book: 100 customers, then how many there are (not a silent cut-off)', custRows.length === 100 && labels(card).some((l) => /^Showing 100 of 240\./.test(l)), [custRows.length, labels(card)]);
    ok('an estimate with no customer is offered a new customer made from what it says', rowsOf(card).some((r) => r.id === 'new' && /^New customer: Wendy Walkin$/.test(r.title)), rowsOf(card).map((r) => r.title).slice(0, 4));
    ok('no Unassign row for an estimate that has no customer', !rowsOf(card).some((r) => r.id === 'unassign'));
    const hit = await card.search.onQuery('caleb@example');
    ok('the search finds a customer by email too', rowsOf({ rows: hit }).some((r) => r.id === 'c:L3'), hit);
    const word = await card.search.onQuery('Cust17 ');
    ok('and by name, then the rest of the list', rowsOf({ rows: word }).some((r) => r.id === 'c:M17'));

    const E = boot();
    E.W._leads = [];
    await E.W.assignEstimateAction('E2');
    ok('with no customers at all the card still opens: it says so and offers a new customer', E.cards.length === 1 && labels(E.cards[0]).some((l) => /^No customers yet\.$/.test(l)) && rowsOf(E.cards[0]).some((r) => r.id === 'new'), labels(E.cards[0] || {}));

    const Z = boot({ estimates: { E2: Object.assign({}, ESTIMATES().E2, { owner: '', addr: '', customerEmail: '', customerPhone: '' }) } });
    await Z.W.assignEstimateAction('E2');
    ok('an estimate that says nothing about who it is for: pick a customer, with no "new customer" row or hint to type one (nothing to make one from)',
      Z.cards.length === 1 && !rowsOf(Z.cards[0]).some((r) => r.id === 'new') && !labels(Z.cards[0]).some((l) => /Type a name or an address/.test(l)) && rowsOf(Z.cards[0]).some((r) => /^c:/.test(r.id)), [rowsOf(Z.cards[0] || {}).map((r) => r.title).slice(0, 3), labels(Z.cards[0] || {})]);

    const P = boot();
    P.answers.push('c:L3');
    await P.W.assignEstimateAction('E2');
    ok('tapping a customer assigns, and says who', same(P.of('registry'), [['registry', 'E2', 'L3']]) && same(P.toasts(), ['✓ Assigned to Caleb']) && P.of('toast')[0][2] === 'success', P.toasts());

    const N = boot();
    N.answers.push('new');
    await N.W.assignEstimateAction('E2');
    const made = N.of('saveLead')[0];
    ok('"New customer" makes one through the app\'s own save, from the name, address, phone and email on the estimate', N.of('saveLead').length === 1 && made[1].firstName === 'Wendy' && made[1].lastName === 'Walkin'
      && made[1].email === 'wendy@example.test' && made[1].phone === '513-555-0177' && /77 Other St/.test(made[1].address), made);
    ok('…and then attaches the estimate to it', N.of('registry').length === 1 && N.of('registry')[0][1] === 'E2' && /^Lnew/.test(N.of('registry')[0][2]) && /^✓ Assigned to Wendy$/.test(N.toasts()[0]), [N.of('registry'), N.toasts()]);

    const R = boot();
    R.saveLeadRefuses = true;
    R.answers.push('new');
    await R.W.assignEstimateAction('E2');
    ok('if the app refuses the new customer the estimate is not attached, and he is told', R.of('registry').length === 0 && same(R.toasts(), ['The customer was not added, so the estimate is not attached yet.']) && R.of('toast')[0][2] === 'error', R.toasts());

    const C = boot();
    await C.W.assignEstimateAction('E2');
    ok('cancel: nothing written, nothing said', C.writes().length === 0 && C.of('registry').length === 0 && C.toasts().length === 0 && C.of('saveLead').length === 0);

    const U = boot();
    U.answers.push('unassign');
    await U.W.assignEstimateAction('E1');
    const uc = U.cards[0] || { rows: [{ id: 'no-card', title: '' }] };
    ok('an estimate with a customer: Unassign is the first row, and no "new customer" is offered over it', rowsOf(uc)[0].id === 'unassign' && /^✕ Unassign \(leave without customer\)$/.test(rowsOf(uc)[0].title) && !rowsOf(uc).some((r) => r.id === 'new'), rowsOf(uc).map((r) => r.title).slice(0, 3));
    ok('…and it unassigns', same(U.of('registry'), [['registry', 'E1', null]]) && U.toasts()[0] === '✓ Estimate unassigned', U.toasts());

    const S = boot({ estimates: { E2: Object.assign({}, ESTIMATES().E2, { signatureStatus: 'sent' }) } });
    S.answers.push('c:L3');
    await S.W.assignEstimateAction('E2');
    ok('a signed or out-for-signature estimate: no card, a sentence, nothing written', S.cards.length === 0 && S.toasts().length === 1 && /out for signature/.test(S.toasts()[0]) && S.of('toast')[0][2] === 'error' && S.writes().length === 0, S.toasts());

    const X = boot({ noRegistry: true });
    await X.W.assignEstimateAction('E2');
    ok('on a page that cannot assign (the customer page): no card, the old words', X.cards.length === 0 && X.toasts().length === 1 && /^Assign not available on this page/.test(X.toasts()[0]), X.toasts());

    const V = boot();
    V.W.NBDRole = { guard: () => false };
    await V.W.assignEstimateAction('E2');
    ok('a read-only role stops before anything shows', V.cards.length === 0 && V.calls.length === 0);
  });

  await section('8. A copy starts with no customer details (SAD-04)', async () => {
    const copyOf = (B, ok2) => {
      B.W._duplicateEstimate = async (id) => {
        B.calls.push(['duplicate', id]);
        if (!ok2) return null;
        const src = B.fs['estimates/' + id];
        const copy = Object.assign({}, src, { leadId: null, name: src.name + ' (copy)', userId: 'u1' });
        B.fs['estimates/Ecopy'] = copy;
        B.reload();
        return 'Ecopy';
      };
    };
    const B = boot();
    copyOf(B, true);
    await B.W.duplicateEstimateAction('E1');
    const w = B.writes(/^estimates\//);
    ok('one small write on the copy clears the first customer\'s name, address, email, phone, claim details and photos', w.length === 1 && w[0][1] === 'estimates/Ecopy' && same(w[0][2], { owner: '', addr: '', customerEmail: '', customerPhone: '', claim: null, photos: [] }), w);
    ok('the copy has no customer and none of their details', B.fs['estimates/Ecopy'].leadId === null && B.fs['estimates/Ecopy'].customerEmail === '' && B.fs['estimates/Ecopy'].owner === '' && B.fs['estimates/Ecopy'].addr === '');
    ok('the list on the page says the same', (() => { const c = B.W._estimates.find((e) => e.id === 'Ecopy'); return !!c && c.owner === '' && c.customerPhone === ''; })());
    ok('the numbers and the name carry over; the original is untouched', B.fs['estimates/Ecopy'].grandTotal === 12775 && /\(copy\)$/.test(B.fs['estimates/Ecopy'].name) && B.est('E1').customerEmail === 'devon@example.test' && B.writes(/^estimates\/E1$/).length === 0);
    ok('success is said once', same(B.toasts(), ['✓ Estimate duplicated']) && B.of('toast')[0][2] === 'success', B.toasts());

    // main's #3436 one-copy-per-tap guard and this branch's clean-up must work together
    const D = boot();
    copyOf(D, true);
    const tap1 = D.W.duplicateEstimateAction('E1');
    const tap2 = D.W.duplicateEstimateAction('E1');
    await Promise.all([tap1, tap2]);
    ok('a double tap on Duplicate makes ONE copy', D.of('duplicate').length === 1, D.of('duplicate'));
    ok('and that one copy still has the first customer\'s details cleared', D.writes(/^estimates\//).length === 1 && D.fs['estimates/Ecopy'].owner === '' && D.fs['estimates/Ecopy'].customerEmail === '', D.writes(/^estimates\//));
    ok('and success is said once', same(D.toasts(), ['✓ Estimate duplicated']), D.toasts());
    await D.W.duplicateEstimateAction('E1');
    ok('a later, separate tap makes the next copy (the guard lets go)', D.of('duplicate').length === 2, D.of('duplicate'));

    const F = boot();
    copyOf(F, true);
    F.failWrite = /^estimates\//;
    await F.W.duplicateEstimateAction('E1');
    ok('if the clean-up does not land he is told the copy still has the first customer\'s details', same(F.toasts(), ['Copied, but the copy still has the first customer\'s details. Open the copy and clear them before you assign it.']) && F.of('toast')[0][2] === 'error', F.toasts());

    const N = boot();
    copyOf(N, false);
    await N.W.duplicateEstimateAction('E1');
    ok('a copy that was not made: the old words, no write', same(N.toasts(), ['Failed to duplicate']) && N.writes().length === 0, N.toasts());
  });

  await section('9. A job template saved with no customer asks first, and can attach one afterwards (NC-12, SADV-02)', async () => {
    const T = boot({ jt: true });
    T.startTemplate();
    ok('fixture: the preview is up with no customer picked', /id="jtLeadSel"/.test(T.body()) && T.of('saveEstimate').length === 0, T.body().slice(0, 120));
    T.answers.push('cancel');
    T.click('create-estimate');
    await tick(30);
    ok('Create with no customer shows the customer card first, and nothing is saved yet', T.cards.length === 1 && T.of('saveEstimate').length === 0, T.cards.length);
    const card = T.cards[0] || { buttons: [], rows: [] };
    ok('the card can be skipped in words that say what happens', (card.buttons || []).some((b) => b.id === 'skip' && b.label === 'Create without a customer'), card.buttons);
    ok('cancel stays on the preview: nothing saved, no success screen', T.of('saveEstimate').length === 0 && !/Estimate created/.test(T.body()));

    T.answers.push('skip');
    T.click('create-estimate');
    await tick(60);
    ok('"Create without a customer": saved once, with no customer', T.of('saveEstimate').length === 1 && !T.of('saveEstimate')[0][1].leadId, T.of('saveEstimate').map((c) => c[1].leadId));
    ok('the success screen says it is not attached, and offers to attach', /Not attached to a customer yet\./.test(T.body()) && /data-jt-action="attach-customer"/.test(T.body()), T.body().slice(0, 400));
    ok('…and there is no Send button yet (a send needs a customer)', !/data-jt-action="send-to-customer"/.test(T.body()));

    T.answers.push('c:L2');
    T.click('attach-customer');
    await tick(80);
    const est1 = T.of('saveEstimate').length ? 'Etpl1' : '';
    ok('Attach a customer: the card, then the dashboard\'s own assign for this estimate', same(T.of('registry'), [['registry', est1, 'L2']]), T.of('registry'));
    ok('he is told who it went to', T.toasts().some((m) => /^✓ Assigned to Glen$/.test(m)), T.toasts());
    ok('the success screen now offers Send, and no longer says "not attached"', /data-jt-action="send-to-customer"/.test(T.body()) && !/Not attached to a customer yet/.test(T.body()) && !/attach-customer/.test(T.body()), T.body().slice(0, 400));

    // Send: on the dashboard the link comes from the dashboard's own minter (V-01).
    T.click('send-to-customer');
    await tick(80);
    ok('Send on the dashboard mints the link with the dashboard\'s minter, for this customer', same(T.of('mint'), [['mint', 'L2', 'dashboard']]), T.of('mint'));
    const link = (T.of('prompt')[0] || [])[1] || '';
    ok('the link opens this estimate with the new token', /estimate-view\.html\?token=TOK-L2&estimateId=Etpl1$/.test(link), link);
    ok('the estimate is marked shared before the link goes out', T.writes(/^estimates\/Etpl1$/).some((c) => c[2].sharedWithHomeowner === true), T.writes(/^estimates\/Etpl1$/));

    const P = boot({ jt: true, portalModule: true });
    P.startTemplate('L3');
    P.click('create-estimate');
    await tick(60);
    P.click('send-to-customer');
    await tick(60);
    ok('on the customer page (which has the portal module) its own minter is used', same(P.of('mint'), [['mint', 'L3', 'customerPage']]), P.of('mint'));

    const N = boot({ jt: true });
    N.W._mintPortalUrl = undefined;
    N.startTemplate('L3');
    N.click('create-estimate');
    await tick(60);
    N.click('send-to-customer');
    await tick(30);
    ok('with neither minter he is told, and nothing is shared', N.toasts().some((m) => /Portal module not loaded/.test(m)) && N.writes(/^estimates\//).every((c) => !c[2].sharedWithHomeowner), N.toasts());
  });

  await section('9a. A failed attach is said on the success screen itself (a toast sits under the templates screen)', async () => {
    const T = boot({ jt: true });
    T.registryFails = true;
    T.startTemplate();
    T.answers.push('skip');
    T.click('create-estimate');
    await tick(60);
    T.answers.push('c:L2');
    T.click('attach-customer');
    await tick(60);
    ok('the words are on the screen, in an alert', /role="alert">Failed to assign<\/div>/.test(T.body()), T.body().slice(-300));
    ok('and he can try again: attach is still offered, Send is not', /attach-customer/.test(T.body()) && !/send-to-customer/.test(T.body()));
    T.registryFails = false;
    T.answers.push('c:L2');
    T.click('attach-customer');
    await tick(60);
    ok('a second try works, and the old words are gone', /send-to-customer/.test(T.body()) && !/Failed to assign/.test(T.body()));
    // Whatever words come back are text on that screen, never markup (SK-04).
    const X = boot({ jt: true });
    X.startTemplate();
    X.answers.push('skip');
    X.click('create-estimate');
    await tick(60);
    X.W.NBDEstimateCustomerLink.pickAndAssign = async () => ({ ok: false, message: 'Pat <img src=x onerror=1> & co' });
    X.click('attach-customer');
    await tick(60);
    ok('the words on the screen are escaped', /role="alert">Pat &lt;img src=x onerror=1&gt; &amp; co<\/div>/.test(X.body()) && !/<img/.test(X.body()), X.body().slice(-300));
    // SOURCE PIN 1 of 4: the card must sit above the templates screen, or it opens behind it.
    const css = read('docs/pro/css/estimate-send.css'), ui = read('docs/pro/js/job-templates-ui.js');
    const card = Number((/\.ecl-back\s*\{\s*z-index:\s*(\d+)/.exec(css) || [])[1]), modal = Number((/#jtModal\{[^}]*z-index:(\d+)/.exec(ui) || [])[1]);
    ok('the customer card is stacked above the Job Templates screen', card > 0 && modal > 0 && card > modal, [card, modal]);
  });

  await section('9b. A template picked for a customer: saved with their name and address, no question asked', async () => {
    const T = boot({ jt: true });
    T.startTemplate('L3');
    ok('fixture: the customer from the card is the picked one', T.mounts.length >= 1 && T.mounts[T.mounts.length - 1].initialLead && T.mounts[T.mounts.length - 1].initialLead.id === 'L3');
    T.click('create-estimate');
    await tick(60);
    const p = (T.of('saveEstimate')[0] || [])[1] || {};
    ok('no card: the customer is already chosen', T.cards.length === 0 && T.of('saveEstimate').length === 1);
    ok('saved for them, with their name and address', p.leadId === 'L3' && p.owner === 'Caleb Ross' && /9 Pine St/.test(p.addr || ''), [p.leadId, p.owner, p.addr]);
    ok('Send is offered, and attach is not', /data-jt-action="send-to-customer"/.test(T.body()) && !/attach-customer/.test(T.body()));
  });

  await section('9d. C8: a template with an unpriced line says so BEFORE asking who it is for (replay 2026-12-14)', async () => {
    // The replay: a siding-patch template whose custom lines have no price opened the customer card
    // first, the rep chose a customer, and only then read "Not saved - 2 items have no price". The
    // card cannot change that answer, so it must not come first.
    const ID = 'jt_ex_vinyl_siding_repair_100sf';
    const SENTENCE = 'Not saved — 2 items have no price: Vinyl siding panels (D4, closest available color), House wrap patch. Type a $/unit on the line or set it in your cost book.';
    const T = boot({ jt: true });
    T.click('quick-use', ID);
    T.click('go-preview');
    ok('fixture: the preview is up with no customer picked', /id="jtLeadSel"/.test(T.body()) && T.of('saveEstimate').length === 0, T.body().slice(0, 120));
    T.answers.push('skip');
    T.click('create-estimate');
    await tick(60);
    ok('no customer card is opened', T.cards.length === 0, T.cards.map((c) => c.title));
    ok('nothing is saved', T.of('saveEstimate').length === 0, T.of('saveEstimate').length);
    ok('the refusal names the lines, in the one sentence the save uses', T.env.byId.jtCreateErr.textContent === SENTENCE, T.env.byId.jtCreateErr.textContent);
    ok('as a toast, once', T.toasts().filter((m) => m === SENTENCE).length === 1, T.toasts());
    ok('and the create button is not left on "Creating…"', !/Creating…/.test(T.body()), T.body().slice(-200));

    // A double tap on Create (a thumb does it) raises the refusal once, not twice.
    const D = boot({ jt: true });
    D.click('quick-use', ID);
    D.click('go-preview');
    D.click('create-estimate');
    D.click('create-estimate');
    await tick(60);
    ok('a double tap on Create: the refusal is one toast', D.toasts().filter((m) => m === SENTENCE).length === 1 && D.cards.length === 0, [D.toasts(), D.cards.length]);
    D.click('create-estimate');
    await tick(1700);
    D.click('create-estimate');
    await tick(30);
    ok('a tap a moment later says it again (the toast is the answer to the tap)', D.toasts().filter((m) => m === SENTENCE).length === 2, D.toasts());

    // A customer already chosen: the same refusal, no save attempt.
    const P = boot({ jt: true });
    P.startTemplate('L3');
    P.click('quick-use', ID);
    P.click('go-preview');
    P.click('create-estimate');
    await tick(60);
    ok('a customer already picked: same refusal, nothing saved, no card', P.of('saveEstimate').length === 0 && P.cards.length === 0 && P.env.byId.jtCreateErr.textContent === SENTENCE, [P.of('saveEstimate').length, P.cards.length, P.env.byId.jtCreateErr.textContent]);

    // The control: a template with every line priced still asks first.
    const K = boot({ jt: true });
    K.startTemplate();
    K.answers.push('cancel');
    K.click('create-estimate');
    await tick(30);
    ok('control: a fully priced template still opens the card first', K.cards.length === 1 && K.env.byId.jtCreateErr.textContent === '', [K.cards.length, K.env.byId.jtCreateErr.textContent]);

    // The save's own refusal is kept for anything the check cannot see, and says the same words.
    const S = boot({ jt: true });
    S.W.JobTemplates.createEstimate = async () => { const e = new Error('[JobTemplates] unpriced: Gutter hanger'); e.unpricedLines = ['Gutter hanger']; throw e; };
    S.startTemplate('L3');
    S.click('create-estimate');
    await tick(60);
    ok('a refusal from the save itself still reads as before', /^Not saved — 1 item has no price: Gutter hanger\. Type a \$\/unit on the line or set it in your cost book\.$/.test(S.toasts().filter((m) => /^Not saved/.test(m))[0] || ''), S.toasts());

    // The check asks the engine which lines it would refuse (JobTemplates.isUnpriced), not a copy of that test.
    // A stand-in engine flags one line only: one item, singular, and the card stays shut.
    const E = boot({ jt: true });
    E.click('quick-use', ID);
    E.click('go-preview');
    E.W.JobTemplates.isUnpriced = (l) => !!l && l.name === 'House wrap patch';
    E.click('create-estimate');
    await tick(60);
    const ONE = 'Not saved — 1 item has no price: House wrap patch. Type a $/unit on the line or set it in your cost book.';
    ok('the engine flags one line: the refusal is for that one line, in the singular, and no card is opened', E.env.byId.jtCreateErr.textContent === ONE && E.cards.length === 0 && E.of('saveEstimate').length === 0, [E.env.byId.jtCreateErr.textContent, E.cards.length]);

    // A line is named by its name, else its code, else "item" (as the save names it).
    const N = boot({ jt: true });
    N.click('quick-use', ID);
    N.click('go-preview');
    const realResolve = N.W.JobTemplates.resolveSelection;
    N.W.JobTemplates.resolveSelection = function () {
      const r = realResolve.apply(this, arguments);
      return Object.assign({}, r, { lines: [{ name: 'Gutter hanger', code: 'GH-1' }, { code: 'XJ-7' }, {}] });
    };
    N.W.JobTemplates.isUnpriced = () => true;
    N.click('create-estimate');
    await tick(60);
    ok('three flagged lines are named by name, then code, then "item"', N.env.byId.jtCreateErr.textContent === 'Not saved — 3 items have no price: Gutter hanger, XJ-7, item. Type a $/unit on the line or set it in your cost book.', N.env.byId.jtCreateErr.textContent);

    // The toast is held back only for the SAME words: a different refusal a moment later is told.
    const M = boot({ jt: true });
    M.click('quick-use', ID);
    M.click('go-preview');
    M.W.JobTemplates.isUnpriced = (l) => !!l && /^Vinyl siding panels/.test(l.name || '');
    M.click('create-estimate');
    M.W.JobTemplates.isUnpriced = (l) => !!l && l.name === 'House wrap patch';
    M.click('create-estimate');
    await tick(60);
    ok('two different refusals in a row are two toasts', M.toasts().filter((m) => /^Not saved — 1 item has no price: /.test(m)).length === 2, M.toasts());

    // ...and the same words are held back for 1.5 s from the toast, not from the last tap.
    const W = boot({ jt: true });
    W.click('quick-use', ID);
    W.click('go-preview');
    W.click('create-estimate');
    await tick(500);
    W.click('create-estimate');
    await tick(1300);
    W.click('create-estimate');
    await tick(30);
    ok('taps at 0 s, 0.5 s and 1.8 s: the repeat at 0.5 s is held back, the one at 1.8 s is told (the window runs from the toast, not from the last tap)', W.toasts().filter((m) => m === SENTENCE).length === 2, W.toasts());
  });

  await section('9c. A customer who is not in this page\'s list is looked up, or dropped in words (V-7)', async () => {
    const A = boot({ jt: true });
    A.W._archivedLeads = [{ id: 'La', firstName: 'Ada', lastName: 'Old', address: '5 Old Rd, Dayton, OH 45402', archived: true }];
    A.startTemplate('La');
    await tick(40);
    const last = A.mounts[A.mounts.length - 1];
    ok('an archived customer is found and shown as the chosen one', !!last.initialLead && last.initialLead.id === 'La' && last.hiddenInput.value === 'La', A.mounts.map((m) => m.initialLead && m.initialLead.id));
    A.click('create-estimate');
    await tick(60);
    const pa = (A.of('saveEstimate')[0] || [])[1] || {};
    ok('saved for them with their name and address (not linked with a blank name)', A.cards.length === 0 && pa.leadId === 'La' && pa.owner === 'Ada Old' && /5 Old Rd/.test(pa.addr || ''), [pa.leadId, pa.owner, pa.addr]);

    const G = boot({ jt: true });
    G.startTemplate('Lgone');
    ok('while it looks, the picker shows no customer and nothing is sent for one', G.mounts[G.mounts.length - 1].initialLead === null && G.mounts[G.mounts.length - 1].hiddenInput.value === '');
    await tick(40);
    ok('a customer that cannot be found: he is told in words', G.toasts().some((m) => m === 'Could not find that customer, so this estimate will not be attached. Pick a customer below.'), G.toasts());
    G.answers.push('skip');
    G.click('create-estimate');
    await tick(60);
    const pg = (G.of('saveEstimate')[0] || [])[1] || {};
    ok('and the estimate is saved with no customer (not linked to one it could not show)', G.of('saveEstimate').length === 1 && !pg.leadId && !pg.owner, [pg.leadId, pg.owner]);

    const S = boot({ jt: true });
    S.leadReadMs = 60;
    S.startTemplate('Lslow');
    const mine = S.mounts[S.mounts.length - 1];
    mine.hiddenInput.value = 'L2';
    mine.onSelect({ id: 'L2', firstName: 'Glen', lastName: 'Hartley' });   // he picks someone while it looks
    await tick(120);
    ok('a late answer about the old customer never undoes what he picked', S.toasts().length === 0 && mine.hiddenInput.value === 'L2', S.toasts());
    S.click('create-estimate');
    await tick(60);
    ok('…and the estimate goes to the one he picked', ((S.of('saveEstimate')[0] || [])[1] || {}).leadId === 'L2' && S.cards.length === 0);
  });

  await section('10. The classic estimator no longer guesses a customer from an address (SAD-10)', async () => {
    const A = loadClassic();
    A.set('Pat Lee', '1 Elm St, Dayton, OH 45402');
    A.answers.push('c:L1');
    await A.save();
    ok('an address that matches a customer shows the card; nothing is attached until he taps', A.cards.length === 1 && A.saved().length === 1, A.cards.length);
    const card = A.cards[0] || { rows: [] };
    ok('…and the match is offered first, with its reason', (rowsOf(card)[0] || {}).id === 'c:L1' && /Same address/.test((rowsOf(card)[0] || {}).sub || ''), rowsOf(card).slice(0, 2));
    ok('a tap on the match saves the estimate for that customer', A.saved()[0].leadId === 'L1', A.saved()[0] && A.saved()[0].leadId);

    const S = loadClassic();
    S.set('Pat Lee', '1 Elm St, Dayton, OH 45402');
    S.answers.push('skip');
    await S.save();
    ok('"Save without a customer" saves it unattached, though the address matches', S.saved().length === 1 && S.saved()[0].leadId === null, S.saved().map((p) => p.leadId));

    const C = loadClassic();
    C.set('Pat Lee', '1 Elm St, Dayton, OH 45402');
    C.answers.push('cancel');
    await C.save();
    ok('cancel saves nothing, and the Save button works again', C.saved().length === 0 && (C.answers.push('skip'), await C.save(), C.saved().length === 1), C.saved().length);

    const P = loadClassic();
    P.set('Pat Lee', '9 Pine');
    P.answers.push('skip');
    await P.save();
    ok('part of an address no longer picks the one customer whose address starts with it (the wrong-customer bug)', P.cards.length === 1 && P.saved()[0].leadId === null, [P.cards.length, P.saved()[0] && P.saved()[0].leadId]);
    ok('…and that customer is not even offered as a match (only an exact phone, email or address is)', P.cards.length === 1 && !labels(P.cards[0]).some((l) => /Looks like/.test(l)), labels(P.cards[0] || { rows: [] }));

    const U = loadClassic();
    U.win._estLinkedLeadId = 'L2';
    U.set('Pat Lee', '1 Elm St, Dayton, OH 45402');
    await U.save();
    ok('an estimate started from a customer (the link in the address bar) saves for that customer with no card', U.cards.length === 0 && U.saved()[0].leadId === 'L2', [U.cards.length, U.saved()[0] && U.saved()[0].leadId]);

    const N = loadClassic();
    N.set('Wendy Walkin', '77 Other St, Dayton, OH 45402');
    N.answers.push('new');
    await N.save();
    ok('no match, one tap: a new customer from the name and address, and the estimate goes to it', N.of('saveLead').length === 1 && N.of('saveLead')[0][1].firstName === 'Wendy' && N.saved()[0].leadId === 'Lnew1', [N.of('saveLead').length, N.saved()[0] && N.saved()[0].leadId]);

    const T = loadClassic({ confirmAnswer: false });
    T.set('Pat Lee', '31 Team Way, Dayton, OH 45402');
    T.answers.push('c:Lteam');
    await T.save();
    ok('a teammate\'s customer still asks first, and "no" saves it unattached', T.of('confirm').length === 1 && /teammate/.test(T.of('confirm')[0][1]) && T.saved()[0].leadId === null, [T.of('confirm').length, T.saved()[0] && T.saved()[0].leadId]);

    const M = loadClassic({ noModule: true });
    M.set('Pat Lee', '1 Elm St, Dayton, OH 45402');
    await M.save();
    ok('if the customer card is not on the page the estimate is still saved, unattached, and never guessed', M.saved().length === 1 && M.saved()[0].leadId === null, M.saved().map((p) => p.leadId));
  });

  await section('11. The Text link works for an estimate with no customer yet (SP-06, V-04, SADV-07, SPV-06)', async () => {
    const W = loadTextShare({ leadId: '', customer: { leadId: '' } });
    const r = await W.T.sendToHomeowner();
    const c = W.checks();
    ok('with no customer the app still asks the server whether this number may be texted', c.length === 1, c);
    ok('…by the number alone (no customer to look up)', c.length === 1 && c[0].recipient === 'number' && !c[0].leadId && /5135550101/.test(String(c[0].phone).replace(/\D/g, '')), c);
    ok('…and Messages opens with the link once the server says yes', r === 'sms' && /^sms:/.test(W.loc.href.replace(/[()\s-]/g, '')) && /tok123/.test(decodeURIComponent(W.loc.href)), [r, W.loc.href]);
    ok('…and the tap on the Text link in the share box does the same', (W.calls.length = 0, W.loc.href = '', (await W.T._textShare()) === 'sms' && W.checks().length === 1 && W.checks()[0].recipient === 'number'), W.checks());

    const B = loadTextShare({ leadId: '', customer: { leadId: '' }, textCheck: { ok: false, code: 'opted_out', reason: 'This number asked not to be texted. Call or email instead.' } });
    const rb = await B.T.sendToHomeowner();
    ok('a number the server says no to is still blocked, with the reason', rb === 'blocked' && !/^sms:/.test(B.loc.href) && B.calls.some((x) => x[0] === 'toast' && /asked not to be texted/.test(x[1]) && x[2] === 'error'), [rb, B.loc.href]);
    ok('…and nothing is marked as sent', !B.calls.some((x) => x[0] === 'marked'));

    // The check itself (phone-share.js, run as a module): a number with no
    // customer behind it is only checked when it is asked for as a number.
    const PS = require(path.join(ROOT, 'docs/pro/js/phone-share.js'));
    const noLead = await PS.checkText({ phone: '(513) 555-0198', leadId: '' });
    const asNumber = await PS.checkText({ phone: '(513) 555-0199', recipient: 'number' });
    ok('phone-share: a number with an empty customer id is refused before the server is asked (why the old call could never work)', noLead.ok === false && noLead.code === 'no_lead', noLead);
    ok('phone-share: the same number asked for as a number goes on to the server check', asNumber.code !== 'no_lead' && asNumber.code !== 'no_phone', asNumber);

    const K = loadTextShare({});
    await K.T.sendToHomeowner();
    const kc = K.checks();
    ok('with a customer the check is still for that customer (nothing changes there)', kc.length === 1 && kc[0].leadId === 'L1' && !kc[0].recipient, kc);
  });

  await section('12. A deal for an estimate keeps up with the estimate\'s customer (V-05)', async () => {
    const CB = loadCloseBoard();
    const est = { id: 'E1', prices: { good: 9000, better: 11000, best: 15000 } };
    const first = CB.createFromEstimate(est, { name: 'Pat Lee', address: '1 Elm St, Dayton, OH 45402', phone: '5135550101' });
    ok('a link sent before the estimate has a customer makes a deal with no customer', first && first.leadId === null, first && first.leadId);
    const again = CB.createFromEstimate(est, { id: 'L1', firstName: 'Pat', lastName: 'Lee', address: '1 Elm St, Dayton, OH 45402', phone: '5135550101' });
    ok('sent again once the estimate is attached: the same deal, now attached to the customer', again && again.id === first.id && again.leadId === 'L1' && CB.getDeals().filter((d) => d.estimateId === 'E1').length === 1, again && [again.id, again.leadId]);
    const third = CB.createFromEstimate(est, { name: 'Pat Lee' });
    ok('sent again with no customer record on hand: the deal keeps the customer it has', third && third.leadId === 'L1', third && third.leadId);
    const other = CB.createFromEstimate(est, { id: 'L2', firstName: 'Glen', lastName: 'Hartley' });
    ok('attached to a different customer later: the deal follows', other && other.leadId === 'L2', other && other.leadId);
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
