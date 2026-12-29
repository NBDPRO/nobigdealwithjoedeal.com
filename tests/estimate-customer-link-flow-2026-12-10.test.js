#!/usr/bin/env node
/**
 * tests/estimate-customer-link-flow-2026-12-10.test.js — the estimate knows
 * its customer: capture, match, create, contact write-back.
 *
 * Reported live (2026-12-10): estimates not linking to customers. An estimate
 * started blank could only be saved "unattached"; a customer the page had not
 * loaded yet was silently not attached; an email typed in the estimate never
 * reached the customer, so Send for Signature was refused by the server.
 *
 * Owner decisions (2026-12-10):
 *   D1  No customer at save or send: the app shows the customer with the same
 *       phone, email or address. One tap attaches. No match: one tap makes a
 *       new customer from what was typed. Never attached automatically.
 *   D2  A typed email or phone the customer does not have is saved on the
 *       customer. A different one is asked about; on yes the old one is kept
 *       as an alternate.
 *
 * Behaviour: the real estimate-v2-ui.js and the real estimate-customer-link.js
 * run on the real engines in a vm (the harness of
 * tests/estimate-new-is-new-2026-12-10.test.js), with fake Firestore helpers
 * that record every read and write in order. The card itself is scripted
 * (its answers are queued); section P runs the real card on a small DOM.
 * Every name, number and address here is invented.
 *
 * Run: node tests/estimate-customer-link-flow-2026-12-10.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const kit = require('./lib/src-kit');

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
const ts = (ms) => ({ toMillis: () => ms });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const LINK_FILE = 'docs/pro/js/estimate-customer-link.js';
const CODE = 'RFG SYN';

// ── a fake page: every id resolves; listeners and children are recorded ──
function makeSandbox() {
  const byId = {};
  function el(tag) {
    const classes = new Set();
    const node = {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '',
      style: {}, dataset: {}, disabled: false, hidden: false, firstChild: null, checked: false, parentNode: null, options: [],
      _kids: [], _on: {},
      classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }, toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); } },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; if (ch) { ch.parentNode = node; node._kids.push(ch); } return ch; },
      setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
      addEventListener(t, fn) { (node._on[t] = node._on[t] || []).push(fn); }, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, insertBefore(n) { return n; },
      focus() {}, setSelectionRange() {}, after() {}, contains() { return true; }, click() {},
      remove() { if (node.id && byId[node.id] === node) delete byId[node.id]; if (node.parentNode) node.parentNode._kids = node.parentNode._kids.filter((k) => k !== node); },
    };
    return node;
  }
  const document = { head: el('head'), body: el('body'), createElement: el, activeElement: null,
    // Every id resolves, except the builder's own modal: ensureModal() must build
    // it (and wire its real click / input handlers) the first time.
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

const FILES = [
  'docs/pro/js/estimate-config.js', 'docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js',
  'docs/pro/js/product-data.js', 'docs/pro/js/roofivent-catalog.js', 'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js', 'docs/pro/js/estimate-catalog-xactimate.js', 'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/care-plan-discount.js', 'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/estimate-finalization.js',
];
const SRC = {};
FILES.concat(['docs/pro/js/estimate-v2-ui.js', LINK_FILE]).forEach((f) => { SRC[f] = read(f); });

// The customers this page has loaded (window._leads), the archived ones
// (window._archivedLeads), and two that exist only in Firestore.
const LEADS = [
  { id: 'L1', firstName: 'Devon', lastName: 'Price', address: '1 Elm St, Dayton, OH 45402', email: 'devon@example.test', phone: '(513) 555-0101' },
  { id: 'L2', firstName: 'Glen', lastName: 'Hartley', address: '2 Oak St, Dayton, OH 45402', email: '', phone: '513-555-0102' },
  { id: 'L3', name: 'Caleb Ross', street: '9 Pine St', city: 'Dayton', state: 'OH', zip: '45402', email: 'caleb@example.test', phone: '' },
];
const ARCHIVED = [{ id: 'A1', firstName: 'Erin', lastName: 'Shelved', address: '5 Fir Ln, Dayton, OH 45402', email: 'erin@example.test', phone: '5135550105', archived: true }];
const AWAY = { id: 'T1', firstName: 'Tess', lastName: 'Teammate', address: '6 Ash Ct, Dayton, OH 45402', email: 'tess@example.test', phone: '5135550106' };
const GONE = { id: 'D1', firstName: 'Dana', lastName: 'Gone', address: '4 Ash Ct, Dayton, OH 45402', email: 'dana@example.test', phone: '5135550104', deleted: true };
const WALKIN = { name: 'Wendy Walkin', email: 'wendy@example.test', phone: '513-555-0177', address: '77 Other St, Dayton, OH 45402' };
// Every piece of customer text a test types or stores: none may reach the console.
const PRIVATE = ['Wendy', 'Walkin', 'wendy@example.test', '513-555-0177', '5135550177', '77 Other St', 'Devon', 'devon@example.test', '555-0101',
  'Hartley', 'glen.new@example.test', 'pat@example.test', 'Shelved', 'Teammate', 'tess@example.test', '9 Pine St', 'Caleb'];

function boot(opts) {
  opts = opts || {};
  const env = makeSandbox();
  const W = env.win;
  FILES.forEach((f) => vm.runInContext(SRC[f], env.sandbox, { filename: path.basename(f) }));
  env.sandbox.EstimateBuilderV2 = W.EstimateBuilderV2;   // in a browser every window.X is also a bare global
  vm.runInContext(SRC[LINK_FILE], env.sandbox, { filename: 'estimate-customer-link.js' });
  vm.runInContext(SRC['docs/pro/js/estimate-v2-ui.js'], env.sandbox, { filename: 'estimate-v2-ui.js' });
  const calls = [];     // every read, write, save, call and toast, in order
  const cards = [];     // every dialog the module asked to show
  const answers = [];   // their answers: an id, or (card) => id
  const L = W.NBDEstimateCustomerLink;
  const B = { failWrites: false, hangWrites: false, failLeadReads: false };
  // With no answer queued a dialog resolves like Esc.
  L.ask = (o) => {
    cards.push(o);
    const a = answers.shift();
    const v = typeof a === 'function' ? a(o) : (a === undefined ? (o && o.escId !== undefined ? o.escId : null) : a);
    return Promise.resolve(v);
  };
  const fsStore = {};
  LEADS.concat(ARCHIVED, [AWAY, GONE]).forEach((l) => { const d = Object.assign({}, l); delete d.id; fsStore['leads/' + l.id] = d; });
  W.db = {};
  W._user = { uid: 'u1' };
  W.doc = (_db, ...segs) => ({ path: segs.join('/') });
  W.getDoc = async (ref) => {
    calls.push(['read', ref.path]);
    await tick(1);
    if (B.failLeadReads && /^leads\//.test(ref.path)) throw new Error('unavailable');
    const d = fsStore[ref.path];
    // A copy, as Firestore gives one (an estimate keeps its timestamps).
    return { exists: () => !!d, data: () => (/^leads\//.test(ref.path) ? JSON.parse(JSON.stringify(d || {})) : Object.assign({}, d)), id: ref.path.split('/').pop() };
  };
  W.setDoc = async (ref, data) => { fsStore[ref.path] = JSON.parse(JSON.stringify(data)); };
  W.deleteDoc = async (ref) => { delete fsStore[ref.path]; };
  W.serverTimestamp = () => 'ts';
  W.arrayUnion = (...v) => ({ __union: v });
  W.updateDoc = async (ref, data) => {
    calls.push(['updateDoc', ref.path, JSON.parse(JSON.stringify(data))]);
    if (B.hangWrites) return new Promise(() => {});   // offline: a write that never settles
    await tick(1);
    if (B.failWrites) throw new Error('permission-denied');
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
  W._leads = (opts.leads || LEADS).map((l) => Object.assign({}, l));
  W._archivedLeads = ARCHIVED.map((l) => Object.assign({}, l));
  if (opts.leadsLoaded !== undefined) W._leadsLoaded = opts.leadsLoaded;
  // The app's own customer create (dashboard-bootstrap.module.js _saveLead).
  if (!opts.noSaveLead) {
    W._saveLead = async (data) => {
      calls.push(['saveLead', JSON.parse(JSON.stringify(data)), { draftInSlot: env.store.nbd_v2_draft_v1 || null }]);
      await tick(1);
      if (B.saveLeadGate) await B.saveLeadGate;   // a slow create: the test lets it go
      if (B.saveLeadRefuses) return null;
      const id = 'Lnew' + (W._leads.length + 1);
      W._leads.unshift(Object.assign({ id }, data));
      fsStore['leads/' + id] = Object.assign({}, data);
      return id;
    };
  }
  let clock = 1000;
  W._saveEstimate = async (payload) => {
    const editId = W._editingEstimateId || null;
    clock += 10;
    await Promise.resolve();
    const data = JSON.parse(JSON.stringify(payload));
    const seen = { leadId: data.leadId, owner: data.owner, customerEmail: data.customerEmail, customerPhone: data.customerPhone };
    if (editId) {
      calls.push(['save', Object.assign({ kind: 'update', id: editId }, seen)]);
      if (fsStore['estimates/' + editId]) Object.assign(fsStore['estimates/' + editId], data, { updatedAt: ts(clock) });
      W._editingEstimateId = null;
      return editId;
    }
    const id = 'est_' + (Object.keys(fsStore).filter((k) => /^estimates\//.test(k)).length + 1);
    calls.push(['save', Object.assign({ kind: 'create', id }, seen)]);
    fsStore['estimates/' + id] = Object.assign({ id, userId: W._user.uid }, data, { createdAt: ts(clock), updatedAt: ts(clock) });
    W._estimates.push(fsStore['estimates/' + id]);
    return id;
  };
  W._functions = {};
  W._httpsCallable = (_f, name) => async (arg) => {
    // The server's own rule (functions/esign-logic.js recipientOnRecord), on
    // the customer record as Firestore holds it at this moment.
    const est = fsStore['estimates/' + (arg && arg.estimateId)] || {};
    const lead = fsStore['leads/' + est.leadId] || null;
    const onRecord = (e) => !!lead && [lead.email].concat(lead.altEmails || []).some((x) => typeof x === 'string' && x.trim().toLowerCase() === String(e).trim().toLowerCase());
    const bad = ((arg && arg.signers) || []).filter((s) => s && s.email && !onRecord(s.email));
    calls.push(['callable', name, JSON.parse(JSON.stringify(arg)), { refused: bad.length > 0 }]);
    if (bad.length) { const e = new Error('That email isn\'t on this customer\'s record.'); e.code = 'failed-precondition'; throw e; }
    return { data: { ok: true, emailed: arg.sendEmail !== false, link: 'https://example.test/pro/esign.html?t=LINK' } };
  };
  W.CloseBoard = {
    createFromEstimate: (est, lead) => { calls.push(['deal', est.id, lead && lead.id]); return { id: 'deal_' + est.id }; },
    getAcceptLink: async (deal) => 'https://example.test/deal/' + deal.id,
    markShared: () => {},
  };
  env.document.getElementById('v2shareBox').hidden = true;
  env.document.getElementById('v2saveCopyBtn').hidden = true;
  const V2 = W.EstimateV2UI;
  const modal = () => env.document.getElementById('estV2Modal');
  return Object.assign(B, {
    env, W, V2, L, T: V2._test, calls, cards, answers, fs: fsStore, store: env.store, logs: env.logs,
    st: () => V2.getState(),
    el: (id) => env.document.getElementById(id),
    of: (kind) => calls.filter((c) => c[0] === kind),
    saves: () => calls.filter((c) => c[0] === 'save').map((c) => c[1]),
    writes: () => calls.filter((c) => c[0] === 'updateDoc' && /^leads\//.test(c[1])),
    toasts: () => calls.filter((c) => c[0] === 'toast').map((c) => c[1]),
    at: (kind) => calls.findIndex((c) => c[0] === kind),
    line: () => env.document.getElementById('v2custLinkText').textContent,
    addShown: () => env.document.getElementById('v2custLinkAdd').hidden === false,
    price: (sqft) => { const s = V2.getState(); s.jobMode = 'cash'; s.measurements.rawSqft = sqft || 2000; if (!s.scope.some((x) => x.code === CODE)) V2.addToScope(CODE); },
    // The rep types into a Customer field: the builder's real input handler.
    typeIn: (c) => Object.keys(c).forEach((k) => {
      const input = { dataset: { customer: k }, value: c[k], tagName: 'INPUT' };
      (modal()._on.input || []).forEach((fn) => fn({ type: 'input', target: input, isTrusted: true }));
    }),
    // A tap on a builder button: the builder's real click handler.
    tap: (action) => {
      const t = { dataset: { action }, tagName: 'BUTTON' };
      t.closest = () => t;
      (modal()._on.click || []).forEach((fn) => fn({ type: 'click', target: t, isTrusted: true, preventDefault() {}, stopPropagation() {} }));
    },
  });
}
const open = (B, o) => { B.W.openEstimateV2Builder(o); return tick(15); };
const typedForGlenC9 = () => ({ name: 'G. Hartley', email: 'glen.new@example.test', phone: '513-555-0102', address: '2 Oak St, Dayton, OH 45402' });
// Reading a card the way a person does.
const rowsOf = (card) => (card.rows || []).filter((r) => r && r.id);
const rowId = (re) => (card) => { const r = rowsOf(card).find((x) => re.test(x.title)); return r ? r.id : 'NO-SUCH-ROW'; };
const btnId = (re) => (card) => { const b = (card.buttons || []).find((x) => re.test(x.label)); return b ? b.id : 'NO-SUCH-BUTTON'; };
const labels = (card) => (card.buttons || []).map((b) => b.label);
const textOf = (card) => [card.title].concat(card.body || [], (card.rows || []).map((r) => r && (r.label || (r.title + ' ' + (r.sub || '') + ' ' + (r.tag || '')))), card.note || '', labels(card)).join('\n');

async function main() {
  await section('0. the harness: the real builder and the real module', async () => {
    const B = boot();
    ok('the builder and the module loaded', !!(B.V2 && B.T && B.L && typeof B.L.ask === 'function'));
    ok('the module has the card, the lookup and the write-back', ['suggest', 'resolveCustomer', 'createFromTyped', 'syncContact', 'applyContact'].every((k) => typeof B.L[k] === 'function'),
      Object.keys(B.L).join());
    ok('the builder can be asked to pick a customer', typeof B.V2.pickCustomer === 'function');
  });

  await section('1. Save with no customer: the card shows the customer with the same phone; one tap attaches (D1, NC-04, SP-05)', async () => {
    const B = boot();
    await open(B, {});
    B.typeIn({ name: 'Devon P', phone: '513.555.0101' });
    B.price();
    let seen = null;
    B.answers.push((card) => { seen = { leadId: B.st().customer.leadId || null, saves: B.saves().length }; return rowId(/Devon Price/)(card); });
    const id = await B.V2.save();
    const card = B.cards[0];
    ok('one card, asking who the estimate is for', B.cards.length === 1 && !!card && card.title === 'Who is this estimate for?', B.cards.map((c) => c.title));
    ok('it lists the customer with the same phone, and says why', !!card && /Looks like a customer you already have/.test(textOf(card)) && rowsOf(card).some((r) => /Devon Price/.test(r.title) && /Same phone number/.test(r.sub)), card && textOf(card));
    ok('it says nothing is attached until a choice is made', !!card && card.note === 'Nothing is attached until you choose.');
    ok('nothing was attached or saved before the tap', !!seen && seen.leadId === null && seen.saves === 0, seen);
    ok('the old "isn\'t attached" question is not asked as well', B.of('confirm').length === 0, B.of('confirm'));
    ok('after the tap the save carries that customer', !!id && B.saves().length === 1 && B.saves()[0].leadId === 'L1', B.saves());
    ok('what the rep typed is kept (the record fills only empty fields)', B.st().customer.name === 'Devon P' && B.st().customer.address === '1 Elm St, Dayton, OH 45402', B.st().customer);
    ok('the rep is told who it was attached to', B.toasts().some((t) => t === 'Attached to Devon Price.'), B.toasts());
    ok('the line under the header names the customer', B.line() === 'Attached to Devon Price' && !B.addShown(), B.line());
  });

  await section('1b. A customer added after the start sets Cash or Insurance too, as opening from the customer does (J-074)', async () => {
    // A blank estimate starts on Insurance. Adding a repair customer to it left it there, unseen,
    // and the quote asked for an insurance deductible.
    const wizard = (B) => kit.loadInVm(['docs/pro/js/ky-insurance-law.js', 'docs/pro/js/estimate-v3-wizard.js'], B.W);
    const start = async (jobType, before) => {
      const B = boot();
      wizard(B);
      B.W._leads.push({ id: 'L9', firstName: 'Rae', lastName: 'Sample', address: '8 Yew St, Dayton, OH 45402', phone: '513-555-0199', jobType });
      await open(B, {});
      B.startMode = B.st().jobMode;
      B.typeIn({ phone: '513.555.0199' });
      if (before) before(B);
      B.answers.push(rowId(/Rae Sample/));
      await B.V2.pickCustomer();
      B.said = B.toasts().filter((t) => /^Attached to Rae Sample/.test(t));
      return B;
    };
    const A = await start('service');
    ok('a blank estimate starts on Insurance; a service customer moves it to Cash', A.startMode === 'insurance' && A.st().customer.leadId === 'L9' && A.st().jobMode === 'cash', [A.startMode, A.st().jobMode]);
    ok('and the toast says so', same(A.said, ['Attached to Rae Sample. Set to Cash.']), A.said);
    const I = await start('insurance');
    ok('an insurance customer leaves it on Insurance, with nothing more to say', I.st().jobMode === 'insurance' && same(I.said, ['Attached to Rae Sample.']), [I.st().jobMode, I.said]);
    const U = await start('');
    ok('no job type and no claim: nothing is changed or said', U.st().jobMode === 'insurance' && same(U.said, ['Attached to Rae Sample.']), [U.st().jobMode, U.said]);
    const P = await start('service', (B) => B.V2.setJobMode('insurance'));
    ok('a choice the rep made is never changed', P.st().jobMode === 'insurance' && same(P.said, ['Attached to Rae Sample.']), [P.st().jobMode, P.said]);
    let was = null;
    const L = await start('service', (B) => { B.V2.addCustomLine({ desc: 'Seal the wall joint', amount: '950' }); was = B.V2.getState().passThru.length; });
    ok('lines already priced: the mode and the price stay, and the toast says what to check', was === 1 && L.st().jobMode === 'insurance'
      && same(L.said, ["Attached to Rae Sample. Still set to Insurance: switch it to Cash if this isn't a claim."]), [L.st().jobMode, L.said]);
    P.V2.close();
    P.answers.push('new');   // continue the last one, or start new?
    await open(P, {});
    P.typeIn({ phone: '513.555.0199' });
    P.answers.push(rowId(/Rae Sample/));
    await P.V2.pickCustomer();
    ok('the next new estimate starts over: the last one\'s choice does not hold it', P.st().jobMode === 'cash', P.st().jobMode);
  });

  await section('1a. A customer picked on the card brings their deductible: the rep is told (DS-6)', async () => {
    const NINA = { id: 'L8', firstName: 'Nina', lastName: 'Cho', address: '3 Fir Ln, Dayton, OH 45402', email: 'nina@example.test', phone: '513-555-0188', deductibleOrOwedByHO: 1500 };
    const B = boot();
    B.W._leads.push(Object.assign({}, NINA));
    await open(B, {});
    B.typeIn({ name: 'Nina C', phone: '513.555.0188' });
    B.price();
    B.answers.push(rowId(/Nina Cho/));
    await B.V2.save();
    ok('the deductible comes from the customer record', B.st().claim.deductible === 1500, B.st().claim);
    ok('and the toast says so, in one sentence with the attach', B.toasts().some((t) => t === 'Attached to Nina Cho. Deductible set to $1,500 from the customer record.'), B.toasts());

    const C = boot();
    C.W._leads.push(Object.assign({}, NINA));
    await open(C, {});
    C.typeIn({ name: 'Nina C', phone: '513.555.0188' });
    C.st().claim.deductible = 1000;
    C.price();
    C.answers.push(rowId(/Nina Cho/));
    await C.V2.save();
    ok('a deductible the rep already has is kept, and the toast does not mention one', C.st().claim.deductible === 1000 && C.toasts().some((t) => t === 'Attached to Nina Cho.'), [C.st().claim, C.toasts()]);
  });

  await section('1b. The card finds a customer by email or address too, shows archived ones, and can search', async () => {
    const B = boot();
    await open(B, {});
    B.typeIn({ name: 'E S', email: 'ERIN@example.test', address: '2 Oak Street' });
    B.price();
    let found = null, none = null;
    B.answers.push((card) => {
      found = card.search && card.search.onQuery('caleb');
      none = card.search && card.search.onQuery('zzzz');
      return rowId(/Erin Shelved/)(card);
    });
    await B.V2.save();
    const card = B.cards[0];
    const rows = card ? rowsOf(card) : [];
    ok('same email (archived customer, flagged) and same address are both offered', rows.some((r) => /Erin Shelved/.test(r.title) && /Same email/.test(r.sub) && r.tag === 'Archived')
      && rows.some((r) => /Glen Hartley/.test(r.title) && /Same address/.test(r.sub)), card && textOf(card));
    ok('there is a search field', !!(card && card.search && card.search.placeholder === 'Search your customers'));
    ok('search finds any other customer by name (a name-only record too)', Array.isArray(found) && found.some((r) => r && /Caleb Ross/.test(r.title || '')), found);
    ok('search with no hit says so', Array.isArray(none) && none.some((r) => r && r.label === 'No customer matches that.'), none);
    ok('the archived customer is attached, and the line says archived', B.saves().length === 1 && B.saves()[0].leadId === 'A1' && B.line() === 'Attached to Erin Shelved (archived)', [B.saves(), B.line()]);
  });

  await section('2. No match: "New customer" makes one from what was typed, through the app\'s own create (SAD-05)', async () => {
    const B = boot();
    await open(B, {});
    B.typeIn(WALKIN);
    B.price();
    B.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const id = await B.V2.save();
    const card = B.cards[0];
    ok('no match is shown', !!card && !/Looks like a customer you already have/.test(textOf(card)), card && textOf(card));
    ok('the new-customer row shows what will be saved', !!card && rowsOf(card).some((r) => r.title === 'New customer: Wendy Walkin' && r.sub === '77 Other St, Dayton, OH 45402 · 513-555-0177 · wendy@example.test'), card && textOf(card));
    const made = B.of('saveLead');
    ok('the customer form\'s own create ran once', made.length === 1, made.length);
    const p = made[0] ? made[0][1] : {};
    ok('with the typed name, address, phone and email', p.firstName === 'Wendy' && p.lastName === 'Walkin' && p.address === WALKIN.address && p.phone === WALKIN.phone && p.email === WALKIN.email && p._createdVia === 'estimate', p);
    ok('the unsaved estimate was put in the autosave slot first (the create can leave the page)', !!(made[0] && made[0][2].draftInSlot && /Wendy Walkin/.test(made[0][2].draftInSlot)), made[0] && made[0][2]);
    ok('the new customer is attached and the estimate saved to them', !!id && B.saves().length === 1 && /^Lnew/.test(B.saves()[0].leadId || ''), B.saves());
    ok('no second write to the new customer: it already has what was typed', B.writes().length === 0, B.writes());
    ok('the rep is told', B.toasts().some((t) => t === 'New customer Wendy Walkin added and attached.'), B.toasts());
    ok('the line names them', B.line() === 'Attached to Wendy Walkin', B.line());

    const C = boot();
    C.saveLeadRefuses = true;
    await open(C, {});
    C.typeIn({ address: '88 Solo Rd, Dayton, OH 45402' });
    C.price();
    C.answers.push(rowId(/^New customer at 88 Solo Rd/));
    const none = await C.V2.save();
    ok('with no name the row is named by the address', !!C.cards[0] && rowsOf(C.cards[0]).some((r) => r.title === 'New customer at 88 Solo Rd, Dayton, OH 45402'), C.cards[0] && textOf(C.cards[0]));
    ok('the create was refused (plan limit, duplicate prompt): nothing attached, nothing saved', none == null && C.saves().length === 0 && !C.st().customer.leadId, [none, C.saves()]);
    ok('and the rep is told both', C.toasts().some((t) => t === 'The customer was not added, so the estimate is not attached yet.') && C.el('v2saveStatus').textContent === 'Not saved. Choose a customer, or save without one.',
      [C.toasts(), C.el('v2saveStatus').textContent]);

    const D = boot();
    await open(D, {});
    D.price();
    D.answers.push('cancel');
    await D.V2.save();
    ok('nothing typed: no new-customer row, and the card says what to type', !!D.cards[0] && !rowsOf(D.cards[0]).some((r) => /^New customer/.test(r.title))
      && /Type a name or an address in the estimate to make a new customer\./.test(textOf(D.cards[0])), D.cards[0] && textOf(D.cards[0]));
  });

  await section('2b. The builder closed while the card was open and "New customer" was tapped: the rep is told where the customer went (SK-08)', async () => {
    const B = boot();
    await open(B, {});
    B.typeIn(WALKIN);
    B.price();
    B.answers.push((card) => { B.V2.close(); return rowId(/^New customer: Wendy Walkin$/)(card); });
    const id = await B.V2.save();
    ok('the customer was made (the create had already run) and nothing was saved or attached', B.of('saveLead').length === 1 && !id && B.saves().length === 0 && !B.st().customer.leadId, [B.of('saveLead').length, id, B.saves()]);
    ok('and the rep is told the customer exists but is not on this estimate', B.toasts().some((t) => t === 'The customer was added, but this estimate was closed first. Find them in your customers.'), B.toasts());
  });

  await section('3. "Save without a customer" is asked once per estimate, also for a send (NC-09)', async () => {
    const B = boot();
    await open(B, {});
    B.typeIn(WALKIN);
    B.price();
    B.answers.push(btnId(/^Save without a customer$/));
    const id = await B.V2.save();
    ok('the card offers it', !!B.cards[0] && same(labels(B.cards[0]), ['Save without a customer', 'Cancel']), B.cards[0] && labels(B.cards[0]));
    ok('saved with no customer', !!id && B.saves().length === 1 && B.saves()[0].leadId == null, B.saves());
    ok('the line still says so, with the way to add one', B.line() === 'No customer yet.' && B.addShown(), B.line());
    const r = await B.V2.sendToHomeowner();
    ok('Send to homeowner right after does not ask again', B.cards.length === 1 && B.of('confirm').length === 0, [B.cards.length, B.of('confirm')]);
    ok('and it goes through on the same estimate', r !== 'failed' && B.saves().length === 2 && B.saves()[1].kind === 'update' && B.of('deal').length === 1, [r, B.saves()]);
    await B.V2.save();
    ok('saving again does not ask again', B.cards.length === 1, B.cards.length);
    // Another estimate is asked about afresh.
    B.V2.close();
    await open(B, {});
    B.typeIn({ name: 'Second Walkin' });
    B.price(3000);
    B.answers.push('cancel');
    const none = await B.V2.save();
    ok('a new estimate is asked afresh', B.cards.length === 2, B.cards.length);
    ok('Cancel saves nothing and says so', none == null && B.saves().length === 3 && B.el('v2saveStatus').textContent === 'Not saved. Choose a customer, or save without one.', [none, B.saves().length, B.el('v2saveStatus').textContent]);

    const C = boot();
    await open(C, {});
    C.typeIn(WALKIN);
    C.price();
    C.answers.push(btnId(/^Send without a customer$/));
    const sent = await C.V2.sendToHomeowner();
    ok('a send words the same card for sending', !!C.cards[0] && same(labels(C.cards[0]), ['Send without a customer', 'Cancel']) && C.cards[0].title === 'Who is this estimate for?', C.cards[0] && labels(C.cards[0]));
    ok('and sends', sent !== 'failed' && C.saves().length === 1 && C.of('deal').length === 1, [sent, C.saves()]);
  });

  await section('4. Send for Signature and Sign Now with no customer: the card, with no way round it (NC-08)', async () => {
    const B = boot();
    await open(B, {});
    B.typeIn(WALKIN);
    B.price();
    const r = await B.T.sendForSignature();
    const card = B.cards[0];
    ok('Send for Signature asks who is signing', !!card && card.title === 'Who is signing?', B.cards.map((c) => c.title));
    ok('there is no "without a customer" button', !!card && same(labels(card), ['Cancel']), card && labels(card));
    ok('Cancel saves nothing and sends nothing', r === 'failed' && B.saves().length === 0 && B.of('callable').length === 0, [r, B.saves(), B.of('callable')]);
    ok('and says what to do, on the line and as a toast', B.el('v2signStatus').textContent === 'Choose the customer who is signing first.' && B.toasts().some((t) => t === 'Choose the customer who is signing first.'),
      [B.el('v2signStatus').textContent, B.toasts()]);
    // Present → Sign Now: the real button.
    B.tap('pres-sign');
    await tick(20);
    ok('Sign Now opens the same card', B.cards.length === 2 && B.cards[1].title === 'Who is signing?' && same(labels(B.cards[1]), ['Cancel']), B.cards.map((c) => c.title));
    ok('and still nothing was saved or sent', B.saves().length === 0 && B.of('callable').length === 0);
    // A "save without" given earlier is not a pass for a signature.
    B.answers.push(btnId(/^Save without a customer$/));
    await B.V2.save();
    const again = await B.T.sendForSignature();
    ok('after "Save without a customer", a signature still asks', again === 'failed' && B.cards.length === 4 && B.cards[3].title === 'Who is signing?' && B.of('callable').length === 0, [again, B.cards.map((c) => c.title)]);
    // Pick the new-customer row: created, attached, sent.
    B.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const done = await B.T.sendForSignature();
    const call = B.of('callable')[0];
    ok('choosing "New customer" then sends, to the email now on their record', done === 'sent' && !!call && call[3].refused === false && same(call[2].signers, [{ name: 'Wendy Walkin', email: 'wendy@example.test' }]), [done, call]);

    const C = boot();
    await open(C, {});
    C.typeIn(WALKIN);
    C.price();
    const s = await C.V2.signOnThisPhone();
    ok('Sign on this phone with no customer: the card comes before any new tab', C.cards.length === 1 && C.of('tab').length === 0 && s === 'failed' && C.saves().length === 0, [C.cards.length, C.of('tab'), s]);
    ok('it is the send card (it may go without a customer), and Cancel says nothing was sent', same(labels(C.cards[0]), ['Send without a customer', 'Cancel'])
      && C.el('v2signStatus').textContent === 'Nothing was sent. Choose a customer, or send without one.', [labels(C.cards[0]), C.el('v2signStatus').textContent]);
    const h = await C.V2.sendToHomeowner();
    ok('Send to homeowner, cancelled the same way: nothing saved, no link made', h === 'failed' && C.cards.length === 2 && C.saves().length === 0 && C.of('deal').length === 0
      && C.el('v2shareStatus').textContent === 'Nothing was sent. Choose a customer, or send without one.', [h, C.saves(), C.el('v2shareStatus').textContent]);
  });

  await section('4b. The customer chosen on the card decides the job: a Kentucky insurance customer still cannot be e-signed by email', async () => {
    const KY = { id: 'K1', firstName: 'Kara', lastName: 'Bluegrass', address: '12 Derby Ln, Covington, KY 41011', email: 'kara@example.test', phone: '859-555-0140', claimNumber: 'CLM-0140', insCarrier: 'Sample Mutual' };
    const B = boot({ leads: LEADS.concat([KY]) });
    B.fs['leads/K1'] = Object.assign({}, KY); delete B.fs['leads/K1'].id;
    await open(B, {});
    B.typeIn({ name: 'Kara B', phone: '(859) 555-0140' });
    B.price();
    ok('(before a customer is chosen nothing marks it as a Kentucky insurance job)', B.el('v2signBtn').classList.contains('v2-ky-off') === false);
    B.answers.push(rowId(/Kara Bluegrass/));
    const r = await B.T.sendForSignature();
    ok('the card was shown and the customer attached', B.cards.length === 1 && B.st().customer.leadId === 'K1' && B.st().claim.number === 'CLM-0140', [B.cards.length, B.st().customer.leadId, B.st().claim]);
    ok('the request is refused after the choice: nothing saved, nothing sent', r === 'ky' && B.saves().length === 0 && B.of('callable').length === 0, [r, B.saves(), B.of('callable')]);
    ok('with the Kentucky reason on the line', /^Kentucky insurance job:/.test(B.el('v2signStatus').textContent), B.el('v2signStatus').textContent);
    // Sign on this phone carries the notices: it goes through for the same customer.
    const s = await B.V2.signOnThisPhone();
    ok('Sign on this phone still works for them', s !== 'failed' && B.saves().length === 1 && B.saves()[0].leadId === 'K1' && B.of('deal').length === 1, [s, B.saves()]);
  });

  await section('5. A typed email the customer does not have is saved on the customer, then the estimate (CS-7, SAD-03, SP-04, V-1, V-02)', async () => {
    const B = boot();
    await open(B, { leadId: 'L2' });
    ok('(the customer has no email)', B.st().customer.name === 'Glen Hartley' && !B.st().customer.email, B.st().customer);
    B.typeIn({ email: 'glen.new@example.test' });
    B.price();
    const id = await B.V2.save();
    ok('no question: it was typed just now and the record had none', B.cards.length === 0, B.cards.map((c) => c.title));
    ok('one write to the customer: the email and nothing else', B.writes().length === 1 && B.writes()[0][1] === 'leads/L2' && same(B.writes()[0][2], { email: 'glen.new@example.test', updatedAt: 'ts' }), B.writes());
    ok('it lands before the estimate is saved', !!id && B.at('updateDoc') !== -1 && B.at('updateDoc') < B.at('save'), [B.at('updateDoc'), B.at('save')]);
    ok('the customer record this page holds has it too', (B.W._leads.find((l) => l.id === 'L2') || {}).email === 'glen.new@example.test');
    ok('the rep is told', B.toasts().some((t) => t === 'Saved this email on Glen Hartley\'s customer record.'), B.toasts());
    ok('the estimate carries it', B.saves()[0].customerEmail === 'glen.new@example.test', B.saves());
    await B.V2.save();
    ok('saving again writes nothing more to the customer', B.writes().length === 1 && B.cards.length === 0, B.writes());
    // The signature request now passes the server's own rule.
    const sent = await B.T.sendForSignature();
    const call = B.of('callable')[0];
    ok('Send for Signature goes through', sent === 'sent' && !!call && call[3].refused === false, [sent, call]);

    const C = boot();
    await open(C, { leadId: 'L3' });
    C.typeIn({ phone: '(513) 555-0133' });
    C.price();
    await C.V2.save();
    ok('a typed phone, same rule: the number and its match key', C.writes().length === 1 && same(C.writes()[0][2], { phone: '(513) 555-0133', phoneDigits: '5135550133', updatedAt: 'ts' }), C.writes());
    ok('told', C.toasts().some((t) => t === 'Saved this phone number on Caleb Ross\'s customer record.'), C.toasts());

    const D = boot();
    await open(D, { leadId: 'L1' });
    D.price();
    await D.V2.save();
    ok('nothing typed that differs: no question and no customer write', D.cards.length === 0 && D.writes().length === 0 && D.saves().length === 1, [D.cards.length, D.writes()]);
  });

  await section('6. A typed email that differs from the record is asked about (D2)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.typeIn({ email: 'devon.work@example.test' });
    B.price();
    B.answers.push(btnId(/^Update customer$/));
    await B.V2.save();
    const q = B.cards[0];
    ok('asked, with both emails', B.cards.length === 1 && !!q && q.title === 'Update the customer?' && same(q.body, ['Devon Price\'s record has a different email.', 'On record: devon@example.test', 'Typed here: devon.work@example.test',
      'Update the customer to this one? The old one is kept as a second email.']) && same(labels(q), ['Update customer', 'Keep the one on record']), q && [q.title, q.body, labels(q)]);
    ok('yes: the new email, the old one kept as a second email, in one write', B.writes().length === 1 && same(B.writes()[0][2], { email: 'devon.work@example.test', altEmails: { __union: ['devon@example.test'] }, updatedAt: 'ts' }), B.writes());
    ok('Firestore now holds both', B.fs['leads/L1'].email === 'devon.work@example.test' && same(B.fs['leads/L1'].altEmails, ['devon@example.test']), B.fs['leads/L1']);
    ok('the estimate is saved with the new one', B.saves().length === 1 && B.saves()[0].customerEmail === 'devon.work@example.test', B.saves());

    const C = boot();
    await open(C, { leadId: 'L1' });
    C.typeIn({ email: 'devon.work@example.test' });
    C.price();
    C.answers.push(btnId(/^Keep the one on record$/));
    await C.V2.save();
    ok('no: nothing is written to the customer', C.cards.length === 1 && C.writes().length === 0, C.writes());
    ok('and the estimate is saved with the record\'s email', C.saves().length === 1 && C.saves()[0].customerEmail === 'devon@example.test' && C.st().customer.email === 'devon@example.test' && C.el('v2custEmail').value === 'devon@example.test',
      [C.saves(), C.st().customer.email, C.el('v2custEmail').value]);

    const D = boot();
    await open(D, { leadId: 'L1' });
    D.typeIn({ phone: '513-555-0199' });
    D.price();
    D.answers.push(btnId(/^Update customer$/));
    await D.V2.save();
    ok('a different phone: asked in its own words', !!D.cards[0] && same(D.cards[0].body, ['Devon Price\'s record has a different phone number.', 'On record: (513) 555-0101', 'Typed here: 513-555-0199',
      'Update the customer to this one? The old one is kept as a second number.']), D.cards[0] && D.cards[0].body);
    ok('yes: the new number, its match key, and the old number kept', D.writes().length === 1 && same(D.writes()[0][2], { phone: '513-555-0199', phoneDigits: '5135550199', altPhone: '(513) 555-0101', updatedAt: 'ts' }), D.writes());

    const E = boot({ leads: [Object.assign({}, LEADS[0], { altPhone: '513-555-0155', phone2: '513-555-0166' })] });
    await open(E, { leadId: 'L1' });
    E.typeIn({ phone: '513-555-0199' });
    E.price();
    await E.V2.save();
    ok('two other numbers already saved: not asked, nothing dropped, and the rep is told where to change them', E.cards.length === 0 && E.writes().length === 0 && E.saves().length === 1
      && E.toasts().some((t) => t === 'Devon Price already has two other phone numbers saved. Open the customer to change them.'), [E.cards.length, E.writes(), E.toasts()]);
  });

  await section('6b. A customer whose only number is under another key: a different number typed is ASKED about, never saved as the main one silently (D2, A2)', async () => {
    const MARA = { id: 'L8', firstName: 'Mara', lastName: 'Lowe', address: '8 Yew Rd, Dayton, OH 45402', email: 'mara@example.test', phone: '', mobilePhone: '513-555-0107' };
    const mk = () => { const X = boot({ leads: LEADS.concat([MARA]) }); X.fs['leads/L8'] = Object.assign({}, MARA); delete X.fs['leads/L8'].id; return X; };
    const B = mk();
    await open(B, { leadId: 'L8' });
    B.typeIn({ phone: '513-555-0190' });
    B.price();
    B.answers.push(btnId(/^Update customer$/));
    await B.V2.save();
    const q = B.cards[0];
    ok('asked in the "different number" words, with the number on record and the typed one; never "has no phone number"',
      B.cards.length === 1 && !!q && q.title === 'Update the customer?' && same(q.body, ['Mara Lowe\'s record has a different phone number.', 'On record: 513-555-0107', 'Typed here: 513-555-0190',
        'Update the customer to this one? The old one is kept as a second number.']) && same(labels(q), ['Update customer', 'Keep the one on record']) && !/has no/.test(textOf(q)), q && [q.title, q.body, labels(q)]);
    ok('yes: the typed number is the main one, in one write; the number under mobilePhone is neither moved nor copied', B.writes().length === 1 && same(B.writes()[0][2], { phone: '513-555-0190', phoneDigits: '5135550190', updatedAt: 'ts' }), B.writes());
    ok('Firestore holds both numbers', B.fs['leads/L8'].phone === '513-555-0190' && B.fs['leads/L8'].mobilePhone === '513-555-0107' && !('altPhone' in B.fs['leads/L8']), B.fs['leads/L8']);
    ok('the estimate is saved with the typed number', B.saves().length === 1 && B.saves()[0].customerPhone === '513-555-0190', B.saves());

    const C = mk();
    await open(C, { leadId: 'L8' });
    C.typeIn({ phone: '513-555-0190' });
    C.price();
    C.answers.push(btnId(/^Keep the one on record$/));
    await C.V2.save();
    ok('"Keep the one on record": nothing is written to the customer', C.cards.length === 1 && C.writes().length === 0 && !('phone' in C.fs['leads/L8'] && C.fs['leads/L8'].phone), [C.cards.length, C.writes()]);
    ok('and the estimate is saved with the number on record', C.saves().length === 1 && C.saves()[0].customerPhone === '513-555-0107', C.saves());

    // A second email is an email too: typing a different one asks, in the email words.
    const NELL = { id: 'L9', firstName: 'Nell', lastName: 'Oak', address: '9 Fir Ln, Dayton, OH 45402', email: '', phone: '513-555-0109', altEmails: ['nell.work@example.test'] };
    const D = boot({ leads: LEADS.concat([NELL]) });
    D.fs['leads/L9'] = Object.assign({}, NELL); delete D.fs['leads/L9'].id;
    await open(D, { leadId: 'L9' });
    D.typeIn({ email: 'nell.home@example.test' });
    D.price();
    D.answers.push(btnId(/^Update customer$/));
    await D.V2.save();
    ok('only a second email on record: asked, with that email, not filled as the main one', D.cards.length === 1 && !!D.cards[0] && D.cards[0].title === 'Update the customer?'
      && same(D.cards[0].body, ['Nell Oak\'s record has a different email.', 'On record: nell.work@example.test', 'Typed here: nell.home@example.test',
        'Update the customer to this one? The old one is kept as a second email.']), D.cards[0] && D.cards[0].body);
    ok('yes: the typed email is the main one; the second email is not written again', D.writes().length === 1 && same(D.writes()[0][2], { email: 'nell.home@example.test', updatedAt: 'ts' })
      && same(D.fs['leads/L9'].altEmails, ['nell.work@example.test']), D.writes());
  });

  await section('6c. A customer whose only number is the match key (phoneDigits): asked, and the key follows the new main number (D5, repair 2026-12-14; E1 restamp)', async () => {
    // Review 2026-12-14: with phone '' and phoneDigits '5135550107' (no other key) the number was filled in silence and the key rewritten.
    // The repair asked first and kept the key on the old number; E1 (owner decision 2026-12-14) flips the write: phoneDigits is the main number's
    // match key (inbound texts and calls find the customer by it), so it follows the new main number and the old number is kept as a second number.
    // Likewise when the only number is under mobilePhone and the key mirrors it: the old number stays under mobilePhone (indexed there), not copied.
    const PIA = { id: 'L10', firstName: 'Pia', lastName: 'Marsh', address: '10 Ash Rd, Dayton, OH 45402', email: 'pia@example.test', phone: '', phoneDigits: '5135550107' };
    const MARA = { id: 'L11', firstName: 'Mara', lastName: 'Lowe', address: '11 Yew Rd, Dayton, OH 45402', email: 'mara.l@example.test', phone: '', mobilePhone: '513-555-0107', phoneDigits: '5135550107' };
    const mk = (lead) => { const X = boot({ leads: LEADS.concat([lead]) }); X.fs['leads/' + lead.id] = Object.assign({}, lead); delete X.fs['leads/' + lead.id].id; return X; };

    const A = mk(PIA);
    await open(A, { leadId: 'L10' });
    A.typeIn({ phone: '513-555-0190' });
    A.price();
    A.answers.push(btnId(/^Update customer$/));
    await A.V2.save();
    const qa = A.cards[0];
    ok('a different number typed: ASKED, with the key\'s number shown as a phone number (not "has no phone number", not filled in silence)',
      A.cards.length === 1 && !!qa && qa.title === 'Update the customer?' && same(qa.body, ['Pia Marsh\'s record has a different phone number.', 'On record: (513) 555-0107', 'Typed here: 513-555-0190',
        'Update the customer to this one? The old one is kept as a second number.']) && same(labels(qa), ['Update customer', 'Keep the one on record']), qa && [qa.title, qa.body, labels(qa)]);
    ok('yes: the typed number is the main one, the old one is kept as altPhone, and phoneDigits is RESTAMPED to the new number (one write)',
      A.writes().length === 1 && same(A.writes()[0][2], { phone: '513-555-0190', phoneDigits: '5135550190', altPhone: '(513) 555-0107', updatedAt: 'ts' }), A.writes());
    ok('Firestore: phoneDigits holds the new main number, and the old number is on the record once, as the alternate', A.fs['leads/L10'].phoneDigits === '5135550190' && A.fs['leads/L10'].altPhone === '(513) 555-0107' && A.fs['leads/L10'].phone === '513-555-0190', A.fs['leads/L10']);
    ok('the estimate is saved with the typed number', A.saves().length === 1 && A.saves()[0].customerPhone === '513-555-0190', A.saves());

    const K = mk(PIA);
    await open(K, { leadId: 'L10' });
    K.typeIn({ phone: '513-555-0190' });
    K.price();
    K.answers.push(btnId(/^Keep the one on record$/));
    await K.V2.save();
    ok('"Keep the one on record": nothing is written to the customer, and the estimate is saved with the number on record', K.cards.length === 1 && K.writes().length === 0 && K.saves().length === 1 && K.saves()[0].customerPhone === '(513) 555-0107', [K.cards.length, K.writes(), K.saves()]);

    const B = mk(MARA);
    await open(B, { leadId: 'L11' });
    B.typeIn({ phone: '513-555-0190' });
    B.price();
    B.answers.push(btnId(/^Update customer$/));
    await B.V2.save();
    ok('mobile mirror: asked with the mobile number on record', B.cards.length === 1 && same(B.cards[0].body.slice(0, 3), ['Mara Lowe\'s record has a different phone number.', 'On record: 513-555-0107', 'Typed here: 513-555-0190']), B.cards[0] && B.cards[0].body);
    ok('mobile mirror, yes: the new main number and its key; mobilePhone is left exactly as it was and the old number is not copied to altPhone',
      B.writes().length === 1 && same(B.writes()[0][2], { phone: '513-555-0190', phoneDigits: '5135550190', updatedAt: 'ts' }) && B.fs['leads/L11'].phoneDigits === '5135550190' && B.fs['leads/L11'].mobilePhone === '513-555-0107' && !('altPhone' in B.fs['leads/L11']), [B.writes(), B.fs['leads/L11']]);
  });

  await section('7. An email that came with a stored estimate is never written silently (D2 askFill)', async () => {
    const B = boot();
    // A saved estimate for a customer with no email, carrying an email nobody typed in this session.
    B.fs['estimates/E7'] = { id: 'E7', userId: 'u1', builder: 'v2', leadId: 'L2', owner: 'Glen Hartley', addr: '2 Oak St, Dayton, OH 45402', customerEmail: 'left.over@example.test', customerPhone: '513-555-0102',
      jobMode: 'cash', tier: 'better', rows: [], createdAt: ts(500), updatedAt: ts(500) };
    B.W._estimates.push(B.fs['estimates/E7']);
    await open(B, { estimateId: 'E7' });
    ok('(reopened with the stored email)', B.st().customer.email === 'left.over@example.test' && B.st().customer.leadId === 'L2', B.st().customer);
    B.price();
    B.answers.push(btnId(/^Not now$/));
    await B.V2.save();
    const q = B.cards[0];
    ok('asked first', B.cards.length === 1 && !!q && q.title === 'Save on the customer?' && same([].concat(q.body), ['Glen Hartley\'s record has no email. Save left.over@example.test on it?']) && same(labels(q), ['Save on customer', 'Not now']),
      q && [q.title, q.body, labels(q)]);
    ok('"Not now": nothing is written to the customer, and the estimate still saves', B.writes().length === 0 && B.saves().length === 1, [B.writes(), B.saves()]);
    B.answers.push(btnId(/^Save on customer$/));
    await B.V2.save();
    ok('"Save on customer": then it is written', B.cards.length === 2 && B.writes().length === 1 && same(B.writes()[0][2], { email: 'left.over@example.test', updatedAt: 'ts' }), B.writes());
  });

  await section('8. A co-owner\'s email is saved as a second email before the request, which gets both signers (V-2, SADV-06)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price();
    B.el('v2coName').value = 'Pat Price';
    B.el('v2coEmail').value = 'Pat@Example.test';
    const r = await B.T.sendForSignature();
    ok('no question for a co-owner', B.cards.length === 0, B.cards.map((c) => c.title));
    ok('one write: the co-owner\'s email joins the customer\'s second emails', B.writes().length === 1 && same(B.writes()[0][2], { altEmails: { __union: ['pat@example.test'] }, updatedAt: 'ts' }), B.writes());
    const call = B.of('callable')[0];
    ok('the write, then the save, then the request', B.at('updateDoc') !== -1 && B.at('updateDoc') < B.at('save') && B.at('save') < B.at('callable'), [B.at('updateDoc'), B.at('save'), B.at('callable')]);
    ok('the request names both signers and the server\'s rule passes', r === 'sent' && !!call && call[3].refused === false && same(call[2].signers, [{ name: 'Devon Price', email: 'devon@example.test' }, { name: 'Pat Price', email: 'pat@example.test' }]), [r, call]);
    ok('the rep is told', B.toasts().some((t) => t === 'Saved the co-owner\'s email on Devon Price\'s customer record.'), B.toasts());
    const again = await B.T.sendForSignature();
    ok('sending again does not write it twice', again === 'sent' && B.writes().length === 1, B.writes());
  });

  await section('9. Sign Now (in person) with a typed email that is not on the record: on the record first, then the request (SADV-05)', async () => {
    const B = boot();
    await open(B, { leadId: 'L2' });
    B.typeIn({ email: 'glen.new@example.test' });
    B.price();
    B.tap('pres-sign');
    for (let i = 0; i < 40 && !B.of('callable').length; i++) await tick(10);
    const call = B.of('callable')[0];
    ok('the customer got the email', B.writes().length === 1 && same(B.writes()[0][2], { email: 'glen.new@example.test', updatedAt: 'ts' }), B.writes());
    ok('before the request went out', !!call && B.at('updateDoc') !== -1 && B.at('updateDoc') < B.at('callable'), [B.at('updateDoc'), B.at('callable')]);
    ok('the request is the in-person one and the server\'s rule passes', !!call && call[2].sendEmail === false && call[3].refused === false && same(call[2].signers, [{ name: 'Glen Hartley', email: 'glen.new@example.test' }]), call);
  });

  await section('10. The customer write fails: no signature request; a plain save still saves', async () => {
    const B = boot();
    B.failWrites = true;
    await open(B, { leadId: 'L2' });
    B.typeIn({ email: 'glen.new@example.test' });
    B.price();
    const r = await B.T.sendForSignature();
    ok('the write was tried', B.writes().length === 1, B.writes());
    ok('nothing was sent, and nothing was saved for it', r === 'failed' && B.of('callable').length === 0 && B.saves().length === 0, [r, B.of('callable'), B.saves()]);
    ok('with the reason on the line', B.el('v2signStatus').textContent === 'This email could not be saved on the customer record, so nothing was sent. Check your connection and try again.', B.el('v2signStatus').textContent);
    const id = await B.V2.save();
    ok('a plain save still saves the estimate', !!id && B.saves().length === 1 && B.saves()[0].customerEmail === 'glen.new@example.test', B.saves());
    ok('and says the customer was not updated', B.toasts().some((t) => t === 'The estimate was saved, but the customer record could not be updated. Try again when you have signal.'), B.toasts());

    // "Not now" on a stored email is not a failure, but a signature cannot go to it.
    const C = boot();
    C.fs['estimates/E10'] = { id: 'E10', userId: 'u1', builder: 'v2', leadId: 'L2', owner: 'Glen Hartley', addr: '2 Oak St, Dayton, OH 45402', customerEmail: 'left.over@example.test', customerPhone: '513-555-0102',
      jobMode: 'cash', tier: 'better', rows: [], createdAt: ts(500), updatedAt: ts(500) };
    C.W._estimates.push(C.fs['estimates/E10']);
    await open(C, { estimateId: 'E10' });
    C.price();
    C.answers.push(btnId(/^Not now$/));
    const no = await C.T.sendForSignature();
    ok('declined: nothing written, nothing sent, and the line says why', no === 'failed' && C.writes().length === 0 && C.of('callable').length === 0 && /^Nothing was sent\./.test(C.el('v2signStatus').textContent), [no, C.el('v2signStatus').textContent]);
  });

  await section('11. Opened for a customer this page has not loaded yet (CS-1, SP-13, SAD-06, CS-2, CS-4)', async () => {
    // The list is still loading when the builder opens (a ?lead= deep link).
    const B = boot({ leads: [], leadsLoaded: false });
    await open(B, { leadId: 'L1' });
    ok('attached at once, and the line says it is looking', B.st().customer.leadId === 'L1' && B.line() === 'Finding the customer…' && !B.addShown(), [B.st().customer, B.line()]);
    ok('not counted as unsaved work', B.T.isDirty() === false);
    B.W._leads = LEADS.map((l) => Object.assign({}, l));
    B.W._leadsLoaded = true;
    for (let i = 0; i < 60 && B.line() === 'Finding the customer…'; i++) await tick(20);
    ok('the list arrives: name, address, email and phone are filled', same([B.st().customer.name, B.st().customer.address, B.st().customer.email, B.st().customer.phone], ['Devon Price', '1 Elm St, Dayton, OH 45402', 'devon@example.test', '(513) 555-0101']), B.st().customer);
    ok('the inputs show them', B.el('v2custName').value === 'Devon Price' && B.el('v2custEmail').value === 'devon@example.test');
    ok('the line names the customer', B.line() === 'Attached to Devon Price', B.line());
    ok('no read was needed', B.of('read').filter((c) => /^leads\//.test(c[1])).length === 0, B.of('read'));
    ok('still not unsaved work (the fill is not the rep\'s edit)', B.T.isDirty() === false);
    B.price();
    await B.V2.save();
    ok('Save goes to that customer with no question', B.cards.length === 0 && B.saves().length === 1 && B.saves()[0].leadId === 'L1' && B.saves()[0].owner === 'Devon Price', [B.cards.length, B.saves()]);

    // A fast Save cannot beat the lookup.
    const F = boot({ leads: [], leadsLoaded: false });
    await open(F, { leadId: 'L1' });
    F.price();
    const saving = F.V2.save();
    await tick(30);
    ok('Save waits while the customer is being found', F.saves().length === 0 && F.cards.length === 0, [F.saves(), F.cards.length]);
    F.W._leads = LEADS.map((l) => Object.assign({}, l));
    F.W._leadsLoaded = true;
    await saving;
    ok('then saves with the customer and their name', F.saves().length === 1 && F.saves()[0].leadId === 'L1' && F.saves()[0].owner === 'Devon Price', F.saves());

    // Not in the list at all (a teammate's customer): one read finds it.
    const C = boot();
    await open(C, { leadId: 'T1' });
    for (let i = 0; i < 60 && C.line() === 'Finding the customer…'; i++) await tick(10);
    ok('one read of that customer', same(C.of('read').filter((c) => /^leads\//.test(c[1])).map((c) => c[1]), ['leads/T1']), C.of('read'));
    ok('attached, with the name and address from the record', C.st().customer.leadId === 'T1' && C.st().customer.name === 'Tess Teammate' && C.st().customer.address === '6 Ash Ct, Dayton, OH 45402' && C.line() === 'Attached to Tess Teammate', [C.st().customer, C.line()]);

    // Archived.
    const D = boot();
    await open(D, { leadId: 'A1' });
    await tick(20);
    ok('an archived customer is found and the line says archived', D.st().customer.leadId === 'A1' && D.st().customer.name === 'Erin Shelved' && D.line() === 'Attached to Erin Shelved (archived)', [D.st().customer, D.line()]);

    // A name-only record with a split address (CS-8).
    const N = boot();
    await open(N, { leadId: 'L3' });
    ok('a name-only record with split address fields fills the name and the address', N.st().customer.name === 'Caleb Ross' && N.st().customer.address === '9 Pine St, Dayton, OH 45402' && N.line() === 'Attached to Caleb Ross', [N.st().customer, N.line()]);

    // No such customer.
    const E = boot();
    await open(E, { leadId: 'NOPE' });
    for (let i = 0; i < 60 && E.line() === 'Finding the customer…'; i++) await tick(10);
    ok('no such customer: the estimate is not attached to anyone', !E.st().customer.leadId && !E.st().leadId, E.st().customer);
    ok('the line says so and offers "Add customer"', E.line() === 'Could not find that customer. This estimate is not attached to anyone.' && E.addShown(), E.line());
    ok('and it is not unsaved work', E.T.isDirty() === false);

    // A deleted customer on a NEW estimate is the same: never attached.
    const G = boot();
    await open(G, { leadId: 'D1' });
    for (let i = 0; i < 60 && G.line() === 'Finding the customer…'; i++) await tick(10);
    ok('a deleted customer is not attached to a new estimate', !G.st().customer.leadId && G.line() === 'Could not find that customer. This estimate is not attached to anyone.', [G.st().customer, G.line()]);
  });

  await section('12. The line under the header, in every state (CS-9); a saved link is never dropped silently (SAD-06)', async () => {
    const B = boot();
    await open(B, {});
    ok('no customer', B.line() === 'No customer yet.' && B.addShown(), B.line());
    B.typeIn({ name: 'Devon', phone: '5135550101' });
    B.answers.push(rowId(/Devon Price/));
    B.tap('pick-customer');
    await tick(20);
    ok('"Add customer" opens the card (no skip button: this is only about attaching)', B.cards.length === 1 && B.cards[0].title === 'Who is this estimate for?' && same(labels(B.cards[0]), ['Cancel']), B.cards[0] && labels(B.cards[0]));
    ok('attached, found', B.st().customer.leadId === 'L1' && B.line() === 'Attached to Devon Price' && !B.addShown(), B.line());
    ok('nothing was saved by attaching', B.saves().length === 0);
    ok('EstimateV2UI.pickCustomer() answers ok when there is already a customer', (await B.V2.pickCustomer()) === 'ok' && B.cards.length === 1);

    // A saved estimate whose customer was deleted.
    const D = boot();
    D.fs['estimates/E12'] = { id: 'E12', userId: 'u1', builder: 'v2', leadId: 'D1', owner: 'Dana Gone', addr: '4 Ash Ct, Dayton, OH 45402', customerEmail: 'dana@example.test', customerPhone: '', jobMode: 'cash', tier: 'better', rows: [],
      createdAt: ts(500), updatedAt: ts(500) };
    D.W._estimates.push(D.fs['estimates/E12']);
    await open(D, { estimateId: 'E12' });
    for (let i = 0; i < 60 && D.line() === 'Finding the customer…'; i++) await tick(10);
    ok('saved estimate, customer deleted: the link is kept and the line says deleted', D.st().customer.leadId === 'D1' && D.line() === 'This estimate\'s customer was deleted.' && !D.addShown(), [D.st().customer.leadId, D.line()]);
    D.price();
    const sent = await D.V2.sendToHomeowner();
    const signed = await D.T.sendForSignature();
    const MSG = 'This estimate\'s customer was deleted, so it cannot be sent. Attach it to a customer from the Estimates list first.';
    ok('sending the link is refused in plain words', sent === 'failed' && D.el('v2shareStatus').textContent === MSG, [sent, D.el('v2shareStatus').textContent]);
    ok('a signature request is refused the same way', signed === 'failed' && D.el('v2signStatus').textContent === MSG, [signed, D.el('v2signStatus').textContent]);
    ok('nothing was saved, made or sent', D.saves().length === 0 && D.of('deal').length === 0 && D.of('callable').length === 0, [D.saves(), D.of('deal'), D.of('callable')]);
    ok('a plain Save keeps the link', !!(await D.V2.save()) && D.saves().length === 1 && D.saves()[0].leadId === 'D1', D.saves());

    // A saved estimate whose customer cannot be read (offline, or not this user's to read).
    const U = boot();
    U.failLeadReads = true;
    U.fs['estimates/E13'] = { id: 'E13', userId: 'u1', builder: 'v2', leadId: 'T1', owner: 'Tess Teammate', addr: '6 Ash Ct, Dayton, OH 45402', customerEmail: '', customerPhone: '', jobMode: 'cash', tier: 'better', rows: [],
      createdAt: ts(500), updatedAt: ts(500) };
    U.W._estimates.push(U.fs['estimates/E13']);
    await open(U, { estimateId: 'E13' });
    for (let i = 0; i < 60 && U.line() === 'Finding the customer…'; i++) await tick(10);
    ok('customer unreadable: the link is kept and the line says it could not be loaded', U.st().customer.leadId === 'T1' && U.line() === 'Attached to a customer this page could not load.' && !U.addShown(), [U.st().customer.leadId, U.line()]);
    U.price();
    ok('Save keeps the link, with no question', !!(await U.V2.save()) && U.saves()[0].leadId === 'T1' && U.cards.length === 0, U.saves());
  });

  await section('13. A saved estimate with no customer, opened from a customer\'s link: that customer is offered first, never attached alone (SPV-05)', async () => {
    const B = boot();
    // Two saved estimates with no customer, as the Estimates list holds them.
    const stored = (id, owner, addr) => {
      B.fs['estimates/' + id] = { id, userId: 'u1', builder: 'v2', leadId: null, owner, addr, customerEmail: '', customerPhone: '', jobMode: 'cash', tier: 'better', rows: [], createdAt: ts(500), updatedAt: ts(500) };
      B.W._estimates.push(B.fs['estimates/' + id]);
    };
    stored('E13a', 'Somebody Else', '31 Far Rd, Dayton, OH 45402');
    stored('E13b', 'Third Person', '');
    await open(B, { estimateId: 'E13a' });
    B.W._estLinkedLeadId = 'L2';   // dashboard ?edit=<customer>&est=<estimate>, set right after the reopen
    ok('reopened with no customer: nothing is attached by the link alone', !B.st().customer.leadId && !B.st().leadId && B.line() === 'No customer yet.', [B.st().customer, B.line()]);
    B.price();
    let seen = 'not asked';
    B.answers.push((card) => { seen = B.st().customer.leadId || null; return rowId(/Glen Hartley/)(card); });
    await B.V2.save();
    const card = B.cards[0];
    const first = card ? (card.rows || [])[0] : null;
    ok('the customer from the link is the first row, with no "same as" reason', !!first && !!first.id && /Glen Hartley/.test(first.title) && !/Same /.test(first.sub || ''), card && textOf(card));
    ok('still not attached while the card is open', seen === null, seen);
    ok('one tap attaches and the estimate is saved to them, as an update', B.saves().length === 1 && B.saves()[0].kind === 'update' && B.saves()[0].id === 'E13a' && B.saves()[0].leadId === 'L2', B.saves());
    ok('what the estimate already said is kept', B.saves().length === 1 && B.saves()[0].owner === 'Somebody Else', B.saves());

    // The hint is for that first reopen only.
    B.V2.close();
    await open(B, { estimateId: 'E13b' });
    B.price();
    B.answers.push('cancel');
    await B.V2.save();
    const later = B.cards[B.cards.length - 1];
    ok('a later estimate on the same page is not offered that customer', B.cards.length === 2 && !!later && !rowsOf(later).some((r) => /Glen Hartley/.test(r.title)), later && textOf(later));
  });

  await section('14. Photos with no customer open the card (V-10)', async () => {
    // The wizard's real addPhotos, run with the builder it would find.
    const wiz = kit.sliceFn(kit.read('docs/pro/js/estimate-v3-wizard.js'), 'addPhotos', { unique: true });
    const run = async (v2) => {
      const msg = { textContent: '' };
      const page = { window: { EstimateV2UI: v2 }, Array, Promise,
        $: (sel) => (sel === '.v3-photo-msg' ? msg : { disabled: false }),
        v2state: () => ({ leadId: null, customer: {} }), v2: () => v2 };
      vm.createContext(page);
      await vm.runInContext('(' + String(wiz) + ')', page)({ files: [{ name: 'roof.jpg' }], value: 'x' });
      return msg.textContent;
    };
    const asked = [];
    const said = await run({ pickCustomer: () => { asked.push(1); return Promise.resolve('cancel'); } });
    ok('the card is opened', asked.length === 1, asked.length);
    ok('with the reason in plain words', said === 'Add the customer first. Photos are saved to their file.', said);
    ok('an older builder without the card still gets the words', (await run({})) === 'Add the customer first. Photos are saved to their file.');
  });

  await section('15. Nothing a customer typed or owns reaches the console', async () => {
    const B = boot();
    await open(B, {});
    B.typeIn(WALKIN);
    B.price();
    B.answers.push(rowId(/^New customer: Wendy Walkin$/));
    await B.V2.save();
    B.el('v2coName').value = 'Pat Walkin';
    B.el('v2coEmail').value = 'pat@example.test';
    await B.T.sendForSignature();
    B.failWrites = true;
    B.typeIn({ email: 'glen.new@example.test', phone: '513-555-0188' });
    B.answers.push(btnId(/^Update customer$/), btnId(/^Update customer$/));
    await B.V2.save();
    B.V2.close();
    B.failWrites = false;
    await open(B, { leadId: 'T1' });
    await tick(30);
    await open(B, { leadId: 'A1' });
    await tick(30);
    ok('(the flows ran: a create, a signature request, a failed write, two lookups)', B.of('saveLead').length === 1 && B.of('callable').length === 1 && B.writes().length >= 2, [B.of('saveLead').length, B.of('callable').length, B.writes().length]);
    const leaked = PRIVATE.filter((p) => B.logs.some((l) => l.indexOf(p) !== -1));
    ok('no name, email, phone or address in any console line', leaked.length === 0, leaked.concat(B.logs.filter((l) => PRIVATE.some((p) => l.indexOf(p) !== -1)).slice(0, 2)));
  });

  // ── Repair pass (2026-12-11): what three skeptics found, each failing first ──

  await section('16. A second tap on Save while the customer is being written makes no second estimate (F1, SK-02)', async () => {
    const B = boot();
    await open(B, { leadId: 'L2' });
    B.typeIn({ email: 'glen.new@example.test' });
    B.price();
    // A slow signal: the customer write takes a while to settle.
    const fast = B.W.updateDoc;
    B.W.updateDoc = async (ref, d) => { await tick(250); return fast(ref, d); };
    const a = B.V2.save();
    await tick(60);
    const btn = B.el('v2saveBtn');
    ok('the button says it is working and cannot be tapped again while the customer is written', btn.disabled === true && /Saving/.test(btn.textContent), [btn.disabled, btn.textContent]);
    const b = B.V2.save();
    B.tap('save');
    const [ia, ib] = await Promise.all([a, b]);
    await tick(20);
    ok('three taps make one estimate', B.saves().length === 1 && B.saves()[0].kind === 'create', B.saves());
    ok('the second tap gets the first one\'s estimate, not nothing', !!ia && ia === ib, [ia, ib]);
    ok('and the customer is written once', B.writes().length === 1, B.writes());
    ok('no stray job-value or unsaved question is left open', B.of('confirm').length === 0, B.of('confirm'));
    await tick(2100);
    ok('afterwards the button can be used again', btn.disabled === false, [btn.disabled, btn.textContent]);
    const c = await B.V2.save();
    ok('a later save is a normal save again (it updates the same estimate)', !!c && B.saves().length === 2 && B.saves()[1].kind === 'update', B.saves());

    const C = boot();
    await open(C, {});
    C.typeIn({ name: 'No Card' });
    C.price();
    C.answers.push(btnId(/^Cancel$/));
    const none = await C.V2.save();
    ok('a save the rep cancels leaves the button usable', none == null && C.el('v2saveBtn').disabled === false && !/Saving/.test(C.el('v2saveBtn').textContent), [C.el('v2saveBtn').disabled, C.el('v2saveBtn').textContent]);

    const D = boot();
    await open(D, { leadId: 'L1' });
    const empty = await D.V2.save();
    ok('a save refused for no line items leaves the button usable', empty == null && D.el('v2saveBtn').disabled === false && !/Saving/.test(D.el('v2saveBtn').textContent), [D.el('v2saveBtn').disabled, D.el('v2saveBtn').textContent]);
  });

  await section('16c. A customer whose only number is a mobile number: the builder fills it (CS-8, F6)', async () => {
    const B = boot();
    B.W._leads.push({ id: 'L7', firstName: 'Mara', lastName: 'Lowe', address: '8 Ash Ct, Dayton, OH 45402', email: 'mara@example.test', phone: '', mobilePhone: '513-555-0107' });
    await open(B, { leadId: 'L7' });
    ok('the phone box is filled from the mobile number', B.st().customer.name === 'Mara Lowe' && B.st().customer.phone === '513-555-0107', B.st().customer);
    B.price();
    await B.V2.save();
    ok('saving writes nothing to the customer and the estimate carries the number', B.writes().length === 0 && B.saves()[0].customerPhone === '513-555-0107', [B.writes(), B.saves()]);
  });

  await section('16d. A customer whose only email is a second email: the builder fills it, so the address is on the screen before anything is sent (E2)', async () => {
    // D4 made Assign and the contact rules fall back to the first usable second email, but the Email box opened blank: the address was then
    // filled in silently at Save / Send, and a Send for Signature with the box left blank signed with an address nobody had seen.
    const NELL = { id: 'L8', firstName: 'Nell', lastName: 'Oak', address: '8 Birch Ct, Dayton, OH 45402', email: '', altEmails: ['n/a', 'Nell.Work@example.test', 'second.alt@example.test'], phone: '513-555-0108' };
    const mk = (lead) => { const X = boot({ leads: LEADS.concat([lead]) }); X.fs['leads/' + lead.id] = Object.assign({}, lead); delete X.fs['leads/' + lead.id].id; return X; };
    const B = mk(NELL);
    await open(B, { leadId: 'L8' });
    ok('the email box is filled with the first usable second email, as stored', B.st().customer.name === 'Nell Oak' && B.st().customer.email === 'Nell.Work@example.test' && B.el('v2custEmail').value === 'Nell.Work@example.test', [B.st().customer, B.el('v2custEmail').value]);
    ok('opening wrote nothing, and the address was not counted as typed by the rep', B.writes().length === 0 && B.cards.length === 0, [B.writes(), B.cards.length]);
    B.price();
    await B.V2.save();
    ok('saving writes nothing to the customer, asks nothing, and the estimate carries the address that was on the screen', B.writes().length === 0 && B.cards.length === 0 && B.saves().length === 1 && B.saves()[0].customerEmail === 'Nell.Work@example.test', [B.writes(), B.cards.length, B.saves()]);

    // Send for Signature with the box as it opened: it signs with the address the rep could see (the send lowercases signer emails, as it always
    // has), and writes nothing to the customer.
    const S = mk(NELL);
    await open(S, { leadId: 'L8' });
    const seen = S.el('v2custEmail').value;
    S.price();
    S.tap('pres-sign');
    for (let i = 0; i < 40 && !S.of('callable').length; i++) await tick(10);
    const call = S.of('callable')[0];
    ok('Sign Now signs with the address that was in the box before the tap, the server\'s rule passes, and the customer record is not written',
      seen === 'Nell.Work@example.test' && !!call && call[3].refused === false && same(call[2].signers, [{ name: 'Nell Oak', email: seen.toLowerCase() }]) && S.writes().length === 0, [seen, call, S.writes()]);

    // Controls: the main email wins over a second one, and a customer with no usable email opens a blank box.
    const M = mk({ id: 'L9', firstName: 'Mo', lastName: 'Finch', address: '9 Cedar Ct, Dayton, OH 45402', email: 'Mo.Main@example.test', altEmails: ['mo.alt@example.test'], phone: '513-555-0109' });
    await open(M, { leadId: 'L9' });
    ok('control: the main email is the one in the box', M.st().customer.email === 'Mo.Main@example.test' && M.el('v2custEmail').value === 'Mo.Main@example.test', [M.st().customer.email, M.el('v2custEmail').value]);
    const E = mk({ id: 'L10', firstName: 'Ed', lastName: 'Lane', address: '10 Fir Ct, Dayton, OH 45402', email: '  ', altEmails: ['n/a', ''], phone: '513-555-0110' });
    await open(E, { leadId: 'L10' });
    ok('the empty case: no usable email under any key (a blank main email, second emails that are not emails): the box stays blank', !E.st().customer.email && !E.el('v2custEmail').value, [E.st().customer.email, E.el('v2custEmail').value]);

    // Mutation check (2026-12-14). A blank main email is no main email: a usable second email fills the box.
    const BL = mk({ id: 'L11', firstName: 'Bo', lastName: 'Vale', address: '11 Elm Ct, Dayton, OH 45402', email: '  ', altEmails: ['n/a', 'Bo.Alt@example.test'], phone: '513-555-0111' });
    await open(BL, { leadId: 'L11' });
    ok('a blank main email and a usable second email: the second one is in the box', BL.st().customer.email === 'Bo.Alt@example.test' && BL.el('v2custEmail').value === 'Bo.Alt@example.test', [BL.st().customer.email, BL.el('v2custEmail').value]);

    // Mutation check (2026-12-14). With the module not on the page the box is the record's own main email (as before E2), and a second email
    // never goes ahead of it.
    const NM = mk({ id: 'L12', firstName: 'Ivy', lastName: 'Cole', address: '12 Oak Ct, Dayton, OH 45402', email: 'Ivy.Main@example.test', altEmails: ['ivy.alt@example.test'], phone: '513-555-0112' });
    delete NM.W.NBDEstimateCustomerLink;
    await open(NM, { leadId: 'L12' });
    ok('no module on the page: the box is the record\'s main email, not a second one', NM.st().customer.name === 'Ivy Cole' && NM.st().customer.email === 'Ivy.Main@example.test' && NM.el('v2custEmail').value === 'Ivy.Main@example.test', [NM.st().customer, NM.el('v2custEmail').value]);
    // The same for an older copy of the module that has no emailOn: the builder asks for it only when it is there, and opens without an error.
    const OM = mk({ id: 'L13', firstName: 'Oz', lastName: 'Dunn', address: '13 Ash Ct, Dayton, OH 45402', email: 'Oz.Main@example.test', altEmails: ['oz.alt@example.test'], phone: '513-555-0113' });
    delete OM.L.emailOn;
    await open(OM, { leadId: 'L13' });
    ok('a module without emailOn: the box is the record\'s main email and nothing threw', OM.st().customer.name === 'Oz Dunn' && OM.st().customer.email === 'Oz.Main@example.test' && OM.el('v2custEmail').value === 'Oz.Main@example.test' && !OM.logs.some((l) => /TypeError|emailOn/.test(l)), [OM.st().customer, OM.el('v2custEmail').value, OM.logs]);

    // Mutation check (2026-12-14). Attaching a customer fills only EMPTY boxes: an email the rep already typed stays in the box, and it is
    // the one the question about the record's different email is about.
    const TY = boot();
    await open(TY, {});
    TY.typeIn({ name: 'Devon P', email: 'rep.typed@example.test', phone: '513.555.0101' });
    TY.price();
    let atQuestion = null;
    TY.answers.push(rowId(/Devon Price/));
    TY.answers.push((card) => { atQuestion = [TY.st().customer.email, TY.el('v2custEmail').value]; return btnId(/^Keep the one on record$/)(card); });
    await TY.V2.save();
    ok('a customer picked after an email was typed: the typed email stays in the box and is the one the record is asked about',
      TY.cards.length === 2 && TY.cards[1].title === 'Update the customer?' && TY.cards[1].body.indexOf('Typed here: rep.typed@example.test') !== -1 && same(atQuestion, ['rep.typed@example.test', 'rep.typed@example.test']), [TY.cards.map((c) => c.title), atQuestion]);
  });

  await section('17b. F10: the customer step throws during Send for Signature: nothing is sent, the line says so, and the tap does not reject (final fix F10)', async () => {
    // The Save path has guarded the contact step since B2 (section 17). Send for Signature called it bare: a throw rejected
    // sendForSignature's promise (an unhandled rejection from the button) with no word to the rep on the line.
    const LINE = 'The customer step did not finish - check the customer link. Nothing was sent.';
    const boom = () => { const e = new Error('Glen Hartley glen.new@example.test 513-555-0102'); e.name = 'TypeError'; throw e; };
    const reject = () => Promise.reject(Object.assign(new Error('Wendy Walkin wendy@example.test'), { name: 'RangeError' }));
    for (const [label, thrower, errName] of [['throws', boom, 'TypeError'], ['rejects', reject, 'RangeError']]) {
      const B = boot();
      await open(B, { leadId: 'L1' });
      B.L.syncContact = thrower;
      B.price();
      let r = null, threw = null;
      try { r = await B.T.sendForSignature(); } catch (e) { threw = e; }
      ok('contact step ' + label + ': Send for Signature answers "failed", it does not reject', r === 'failed' && !threw, [r, threw && threw.name]);
      ok('...the line says the step did not finish and that nothing was sent, as an error', B.el('v2signStatus').textContent === LINE && B.el('v2signStatus').classList.contains('v2-status-err'), B.el('v2signStatus').textContent);
      ok('...nothing was saved, written or sent, and it is toasted once', B.saves().length === 0 && B.writes().length === 0 && B.of('callable').length === 0 && B.toasts().filter((m) => m === LINE).length === 1, [B.saves().length, B.writes().length, B.of('callable').length, B.toasts()]);
      ok('...the button is enabled again and a second tap is not "busy"', B.el('v2signBtn').disabled === false, B.el('v2signBtn').disabled);
      ok('...the console gets the error name only: nothing the customer typed or owns', B.logs.some((l) => /customer step failed/.test(l) && l.indexOf(errName) !== -1) && !B.logs.some((l) => /Glen|Hartley|glen\.new|555-0102|Wendy|Walkin|wendy@example/.test(l)), B.logs);
      // The same tap once the step works again goes through (the lock came off).
      B.L.syncContact = undefined; delete B.L.syncContact;
    }

    // Sign Now (in person): the signing tab that was opened inside the tap is closed again.
    const I = boot();
    await open(I, { leadId: 'L1' });
    I.L.syncContact = boom;
    I.price();
    let ri = null, thrownI = null;
    try { ri = await I.T.sendForSignature({ inPerson: true }); } catch (e) { thrownI = e; }
    ok('Sign Now: "failed", no rejection, the same line, and no signing tab left open', ri === 'failed' && !thrownI && I.el('v2signStatus').textContent === LINE && I.of('tab').length === I.of('tab-closed').length, [ri, thrownI && thrownI.name, I.el('v2signStatus').textContent, I.of('tab').length, I.of('tab-closed').length]);

    // The held "Attached to ..." note is still told (F5's hold is closed by the finally), and nothing is said about a send.
    const H = boot();
    await open(H, {});
    H.typeIn({ name: 'D. Price', phone: '513-555-0101' });
    H.price();
    H.L.syncContact = boom;
    H.answers.push(rowId(/Devon Price/));
    let rh = null, thrownH = null;
    try { rh = await H.T.sendForSignature(); } catch (e) { thrownH = e; }
    ok('attached through the card, then the step throws: "failed", no rejection, the line says so, the attach is told once, no send was claimed',
      rh === 'failed' && !thrownH && H.el('v2signStatus').textContent === LINE && H.cards.length === 1 && H.toasts().filter((m) => m === 'Attached to Devon Price.').length === 1 && H.toasts().every((m) => !/Contract sent|sent for signature/i.test(m)) && H.of('callable').length === 0, [rh, thrownH && thrownH.name, H.el('v2signStatus').textContent, H.toasts()]);

    // Control: with nothing throwing the same send goes out.
    const N = boot();
    await open(N, { leadId: 'L1' });
    N.price();
    const rn = await N.T.sendForSignature();
    ok('control: with the step working the request goes out and the line carries no "did not finish"', rn === 'sent' && N.of('callable').length === 1 && N.el('v2signStatus').textContent.indexOf('did not finish') === -1, [rn, N.el('v2signStatus').textContent]);

    // Mutation checks (F10). The sandbox console above flattens its arguments with JSON.stringify, and an Error's message is not
    // enumerable: a console.warn that was handed the whole error would still have looked clean there. A browser console prints the
    // message, the stack and the properties. So: the raw arguments the page logs are checked here, and every one is a string.
    for (const [label, thrower, errName] of [['throws', boom, 'TypeError'], ['rejects', reject, 'RangeError']]) {
      const R = boot();
      await open(R, { leadId: 'L1' });
      const raw = [];
      R.env.sandbox.console.warn = (...a) => { raw.push(a); };
      R.L.syncContact = thrower;
      R.price();
      const rr = await R.T.sendForSignature();
      const logged = raw.filter((a) => /customer step failed/.test(String(a[0])));
      ok('F10: the contact step ' + label + ': the page logs it once, with the error NAME as text and no error object (no message, no stack)', rr === 'failed' && logged.length === 1 && logged[0].every((x) => typeof x === 'string') && logged[0].indexOf(errName) !== -1, [rr, logged.map((a) => a.map((x) => typeof x))]);
    }
    // A step that rejects with nothing at all (a bare Promise.reject()): the guard itself must not throw on it.
    for (const [label, thrown] of [['undefined', undefined], ['null', null]]) {
      const U = boot();
      await open(U, { leadId: 'L1' });
      U.L.syncContact = () => Promise.reject(thrown);
      U.price();
      let ru = null, threwU = null;
      try { ru = await U.T.sendForSignature(); } catch (e) { threwU = e; }
      ok('F10: a contact step that rejects with ' + label + ': "failed", no rejection, the same line, nothing sent', ru === 'failed' && !threwU && U.el('v2signStatus').textContent === LINE && U.of('callable').length === 0 && U.saves().length === 0, [ru, threwU && threwU.message, U.el('v2signStatus').textContent]);
      ok('F10: ...and the button is enabled again', U.el('v2signBtn').disabled === false, U.el('v2signBtn').disabled);
    }
  });

  await section('16b. A second tap on Send for Signature, before anything is asked, sends one request (F1)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price();
    const p1 = B.T.sendForSignature();
    const p2 = B.T.sendForSignature();
    const r = await Promise.all([p1, p2]);
    ok('one request went out and the second tap was told it is busy', B.of('callable').length === 1 && r.indexOf('busy') !== -1, [B.of('callable').length, r]);
    ok('one estimate was saved', B.saves().length === 1, B.saves());
  });

  await section('17. The customer step throws unexpectedly: the save still saves, and the line under the button says the step did not finish (B2, repair 2026-12-14)', async () => {
    const SAYS = 'Saved. The customer step did not finish - check the customer link.';
    // D8 (review 2026-12-14): the line under the button already starts "✓ Saved — estimate #…", and the toast sentence began "Saved." again, so
    // "Saved" stood twice on one line. The toast keeps its wording; the line carries the same warning without the second "Saved".
    const LINE = 'The customer step did not finish - check the customer link.';
    const lineOk = (t) => t.indexOf('✓ Saved — estimate #') === 0 && t.slice(-LINE.length - 1) === ' ' + LINE && (t.match(/Saved/g) || []).length === 1;
    const boom = () => { const e = new Error('Glen Hartley glen.new@example.test 513-555-0102'); e.name = 'TypeError'; throw e; };

    // The contact step throws (the customer is attached).
    const B = boot();
    B.L.syncContact = boom;
    await open(B, { leadId: 'L2' });
    B.price();
    const id = await B.V2.save();
    ok('the estimate is still saved, with its customer', !!id && B.saves().length === 1 && B.saves()[0].leadId === 'L2', B.saves());
    ok('the line under the button says the customer step did not finish, with "Saved" once', lineOk(B.el('v2saveStatus').textContent), B.el('v2saveStatus').textContent);
    ok('the line is the warning colour, not the all-clear green', /orange/.test(B.el('v2saveStatus').style.color) && !/green/.test(B.el('v2saveStatus').style.color), B.el('v2saveStatus').style.color);
    ok('a warning toast says it too', B.toasts().indexOf(SAYS) !== -1, B.toasts());
    ok('the console gets the error name only: nothing the customer typed or owns', B.logs.some((l) => /customer step failed/.test(l) && /TypeError/.test(l)) && !B.logs.some((l) => /Glen|Hartley|glen\.new|555-0102/.test(l)), B.logs);

    // The customer card throws (no customer yet): the rep still gets the unattached question, and the line says so.
    const C = boot();
    C.L.suggest = () => { throw Object.assign(new Error('Wendy Walkin wendy@example.test'), { name: 'RangeError' }); };
    await open(C, {});
    C.typeIn(WALKIN);
    C.price();
    const cid = await C.V2.save();
    ok('the estimate still saves (after the plain "not attached" question)', !!cid && C.saves().length === 1 && C.of('confirm').length === 1, [C.saves(), C.of('confirm')]);
    ok('and the line says the customer step did not finish, with "Saved" once, and the toast keeps its own wording', lineOk(C.el('v2saveStatus').textContent) && C.toasts().indexOf(SAYS) !== -1, [C.el('v2saveStatus').textContent, C.toasts()]);
    ok('nothing typed reaches the console here either', !C.logs.some((l) => /Wendy|Walkin|wendy@example|555-0177/.test(l)), C.logs);

    // Controls: a normal save carries no such line, and a failed contact write keeps its own, different sentence.
    const N = boot();
    await open(N, { leadId: 'L1' });
    N.price();
    await N.V2.save();
    ok('a normal save never says the step did not finish', N.el('v2saveStatus').textContent.indexOf('did not finish') === -1 && N.toasts().indexOf(SAYS) === -1, [N.el('v2saveStatus').textContent, N.toasts()]);
    const F = boot();
    F.failWrites = true;
    await open(F, { leadId: 'L2' });
    F.typeIn({ email: 'glen.new@example.test' });
    F.price();
    await F.V2.save();
    ok('a contact write that fails (not a throw) keeps its own sentence and not this one', F.toasts().indexOf('The estimate was saved, but the customer record could not be updated. Try again when you have signal.') !== -1 && F.toasts().indexOf(SAYS) === -1, F.toasts());

    // E3 (2026-12-14): the same treatment for the failed contact write. The line read "✓ Saved — estimate #… The estimate was saved, but the
    // customer record could not be updated…": "saved" twice on one line. It now carries the clause the toast ends with; the toast keeps its sentence.
    const CUST_FAILED_TOAST = 'The estimate was saved, but the customer record could not be updated. Try again when you have signal.';
    const CLAUSE = 'The customer record could not be updated. Try again when you have signal.';
    const savedTimes = (t) => (t.match(/saved/gi) || []).length;
    const clauseOk = (t) => t.indexOf('✓ Saved — estimate #') === 0 && t.slice(-CLAUSE.length - 1) === ' ' + CLAUSE && savedTimes(t) === 1;
    ok('E3: a failed contact write: the line says Saved once, and the second clause starts "The customer record could not be updated"', clauseOk(F.el('v2saveStatus').textContent), F.el('v2saveStatus').textContent);
    ok('E3: …in the warning colour, and the toast keeps its full sentence, once, as a warning',
      /orange/.test(F.el('v2saveStatus').style.color) && F.of('toast').filter((c) => c[1] === CUST_FAILED_TOAST).length === 1 && F.of('toast').filter((c) => c[1] === CUST_FAILED_TOAST).every((c) => c[2] === 'warning'), [F.el('v2saveStatus').style.color, F.of('toast')]);
    ok('E3: a normal save and the "did not finish" line are not touched by it', savedTimes(N.el('v2saveStatus').textContent) === 1 && N.el('v2saveStatus').textContent.indexOf(CLAUSE) === -1 && savedTimes(B.el('v2saveStatus').textContent) === 1 && B.el('v2saveStatus').textContent.indexOf(CLAUSE) === -1, [N.el('v2saveStatus').textContent, B.el('v2saveStatus').textContent]);

    // Mutation check (2026-12-14). The whole line, exactly: nothing sits between the estimate number and the clause.
    ok('E3: the line is exactly "✓ Saved — estimate #<number>… " and the clause', F.el('v2saveStatus').textContent === '✓ Saved — estimate #' + F.saves()[0].id.substring(0, 8) + '… ' + CLAUSE, F.el('v2saveStatus').textContent);
    // Mutation check (2026-12-14). When the lead stamp-back warning of _saveEstimate is on the line as well, both stay, in that order, and the
    // customer clause is still the short one (the full sentence stays on the toast); the line is the warning colour.
    const STAMP = 'Estimate saved, but the customer\'s job value / primary estimate did not update. Open the customer and check it.';
    const S = boot();
    S.failWrites = true;
    await open(S, { leadId: 'L2' });
    S.typeIn({ email: 'glen.new@example.test' });
    S.price();
    S.W._saveEstimateWarning = STAMP;
    await S.V2.save();
    ok('E3: with the lead stamp-back warning on the line too: the warning, then the short clause; orange; the toast keeps the full sentence once',
      S.el('v2saveStatus').textContent === '✓ Saved — estimate #' + S.saves()[0].id.substring(0, 8) + '… ' + STAMP + ' ' + CLAUSE && /orange/.test(S.el('v2saveStatus').style.color)
      && S.of('toast').filter((c) => c[1] === CUST_FAILED_TOAST).length === 1, [S.el('v2saveStatus').textContent, S.el('v2saveStatus').style.color, S.of('toast')]);

    // Mutation check (2026-12-14). The toast is a warning, and the console is handed plain text, never the error itself.
    ok('the toast is a warning, once', B.of('toast').filter((c) => c[1] === SAYS).length === 1 && B.of('toast').filter((c) => c[1] === SAYS).every((c) => c[2] === 'warning'), B.of('toast'));
    const R = boot();
    const rawArgs = [];
    R.env.sandbox.console.warn = (...a) => { rawArgs.push(a); };
    R.L.syncContact = boom;
    await open(R, { leadId: 'L2' });
    R.price();
    await R.V2.save();
    const mine = rawArgs.filter((a) => /customer step failed/.test(String(a[0])));
    ok('the console is handed text only (an Error object would carry its message and stack, and with them what the customer typed)', mine.length === 1 && mine[0].every((x) => typeof x === 'string') && mine[0].join(' ').indexOf('TypeError') !== -1, rawArgs);

    // A contact write that fails and THEN the step throws: the first, more specific sentence stays, this one is not put over it.
    const T2 = boot();
    T2.failWrites = true;
    const realSync = T2.L.syncContact;
    T2.L.syncContact = async (...a) => {
      const r = await realSync.apply(T2.L, a);
      const realLogic = T2.W.EstimateLogic; let hits = 0;
      Object.defineProperty(T2.W, 'EstimateLogic', { configurable: true, get() { if (!hits++) throw new TypeError('boom'); return realLogic; }, set() {} });
      return r;
    };
    await open(T2, { leadId: 'L2' });
    T2.typeIn({ email: 'glen.new@example.test' });
    T2.price();
    await T2.V2.save();
    const CUST_FAILED = 'The estimate was saved, but the customer record could not be updated. Try again when you have signal.';
    ok('(the step did throw after the contact write failed)', T2.logs.some((l) => /customer step failed/.test(l) && /TypeError/.test(l)) && T2.saves().length === 1, [T2.logs.filter((l) => /customer step/.test(l)), T2.saves().length]);
    ok('the failed-contact sentence is kept, and the "did not finish" one is not put over it', T2.toasts().indexOf(CUST_FAILED) !== -1 && T2.toasts().indexOf(SAYS) === -1
      && T2.el('v2saveStatus').textContent.indexOf(CLAUSE) !== -1 && savedTimes(T2.el('v2saveStatus').textContent) === 1 && T2.el('v2saveStatus').textContent.indexOf('did not finish') === -1, [T2.toasts(), T2.el('v2saveStatus').textContent]);

    // A throw that is not an Error (nothing to read a name from) is still said, and still saves.
    for (const [label, thrown] of [['undefined', undefined], ['a plain string', 'no name here'], ['null', null]]) {
      const U2 = boot();
      U2.L.syncContact = async () => { throw thrown; };
      await open(U2, { leadId: 'L2' });
      U2.price();
      const uid2 = await U2.V2.save();
      ok('the step throws ' + label + ': the estimate is saved and the line and the toast still say it did not finish', !!uid2 && U2.saves().length === 1 && lineOk(U2.el('v2saveStatus').textContent) && U2.toasts().indexOf(SAYS) !== -1, [U2.el('v2saveStatus').textContent, U2.toasts()]);
    }
  });

  await section('18. C6: one Send for Signature is not a pile of toasts, and "Nothing was sent" never sits beside "Contract sent" (replay 2026-12-14)', async () => {
    // The replay's pile after one Send for Signature: "Attached to Pat Marlowe", "Saved this email on
    // Pat Marlowe's customer record", "Nothing was sent. You can draft a stage email for Pat Marlowe from
    // their customer page", "Estimate saved", "Contract sent for signature": five toasts, covering the
    // button for ~4 s, and two of them contradicting each other. The stage-email toast comes from the
    // real nbd-comms.js (a New customer's first estimate moves them to Contacted), so it runs here, and
    // the stand-in for the dashboard's save makes the same move.
    const COMMS = read('docs/pro/js/nbd-comms.js');
    function withComms(B) {
      B.env.sandbox.AbortController = AbortController;
      B.env.sandbox.CustomEvent = function () {};
      vm.runInContext(COMMS, B.env.sandbox, { filename: 'nbd-comms.js' });
      const inner = B.W._saveEstimate;
      B.W._saveEstimate = async (p) => {
        const id = await inner(p);
        // dashboard-bootstrap.module.js: the first estimate of a New customer → Contacted → the stage toast.
        if (id && p.leadId && !B.noBump) await B.W.EmailDrip.onStageChange(p.leadId, 'new', 'contacted');
        return id;
      };
      return B;
    }
    const NOTHING = /Nothing was sent/;
    const typedForGlen = { name: 'G. Hartley', email: 'glen.new@example.test', phone: '513-555-0102', address: '2 Oak St, Dayton, OH 45402' };

    // A matched customer (tapped on the card) and a typed new email.
    const B = withComms(boot());
    await open(B, {});
    B.typeIn(typedForGlen);
    B.price();
    B.answers.push((card) => rowId(/Glen Hartley/)(card));
    const r = await B.T.sendForSignature();
    const t = B.toasts();
    ok('the contract went out', r === 'sent' && B.of('callable').length === 1 && B.of('callable')[0][3].refused === false, [r, B.of('callable')]);
    ok('the typed email is on the customer, and the customer is attached', (B.W._leads.find((l) => l.id === 'L2') || {}).email === 'glen.new@example.test' && B.st().customer.leadId === 'L2', B.st().customer);
    ok('at most two toasts for the whole send', t.length <= 2, t);
    ok('...one of them is the one sentence: saved, attached, the email on their record', t.indexOf('Estimate saved and attached to Glen Hartley; email added to their record.') !== -1, t);
    ok('...the other is "Contract sent for signature"', t.indexOf('Contract sent for signature') !== -1, t);
    ok('no toast says "Nothing was sent" when an envelope went out', !t.some((m) => NOTHING.test(m)), t);
    ok('...and none of the three it replaces is shown as well', !t.some((m) => /^Attached to |^Saved this email on |^✓ Estimate saved$/.test(m)), t);

    // The hold is over once the send is: the same stage move toasts again.
    const before = B.toasts().length;
    await B.W.EmailDrip.onStageChange('L2', 'contacted', 'inspected');
    ok('after the send the stage toast is back (the hold was released)', B.toasts().length === before + 1 && NOTHING.test(B.toasts()[before]), B.toasts().slice(before));

    // A send that fails still releases it.
    const F = withComms(boot());
    await open(F, {});
    F.typeIn(typedForGlen);
    F.price();
    F.answers.push((card) => rowId(/Glen Hartley/)(card));
    F.W._httpsCallable = () => async () => { throw Object.assign(new Error('internal'), { code: 'functions/internal' }); };
    const rf = await F.T.sendForSignature();
    const nf = F.toasts().length;
    await F.W.EmailDrip.onStageChange('L2', 'contacted', 'inspected');
    ok('a failed send releases the hold too', rf === 'failed' && F.toasts().length === nf + 1, [rf, F.toasts()]);

    // Control: a plain Save is not a send: its stage toast is still honest, and its toasts still merge.
    const S = withComms(boot());
    await open(S, {});
    S.typeIn(typedForGlen);
    S.price();
    S.answers.push((card) => rowId(/Glen Hartley/)(card));
    await S.V2.save();
    const ts = S.toasts();
    ok('control: a plain Save keeps the stage-email toast (nothing was sent, and says so)', ts.some((m) => NOTHING.test(m)), ts);
    ok('...and its three toasts are one sentence', ts.indexOf('Estimate saved and attached to Glen Hartley; email added to their record.') !== -1 && !ts.some((m) => /^Attached to |^Saved this email on |^✓ Estimate saved$/.test(m)), ts);

    // Only when all three happen: attached and saved, with nothing written to the customer, stays two toasts as before.
    const A = withComms(boot());
    await open(A, {});
    A.typeIn({ name: 'D. Price', email: 'devon@example.test', phone: '(513) 555-0101', address: '1 Elm St, Dayton, OH 45402' });
    A.price();
    A.answers.push((card) => rowId(/Devon Price/)(card));
    await A.V2.save();
    const ta = A.toasts();
    ok('attached and saved with nothing to write: the two toasts it always raised', ta.indexOf('Attached to Devon Price.') !== -1 && ta.indexOf('✓ Estimate saved') !== -1, ta);
    ok('...and no merged sentence', !ta.some((m) => /^Estimate saved and attached/.test(m)), ta);
    const ONLY = (list, re) => JSON.stringify(list.filter((m) => re.test(m)));
    ok('...each told once, the attach first (nothing twice, nothing after the saved toast)', ONLY(ta, /^Attached to |^✓ Estimate saved$/) === JSON.stringify(['Attached to Devon Price.', '✓ Estimate saved']), ta);

    // A customer already on the estimate and an email written: saved and written, as before (not attached just now).
    const P = withComms(boot());
    await open(P, { leadId: 'L2' });
    P.typeIn({ email: 'glen.new@example.test' });
    P.price();
    await P.V2.save();
    const tp = P.toasts();
    ok('already attached: "Saved this email" and "Estimate saved" stay as they were', tp.indexOf('Saved this email on Glen Hartley\'s customer record.') !== -1 && tp.indexOf('✓ Estimate saved') !== -1, tp);
    ok('...once each, the email first', JSON.stringify(tp.filter((m) => /^Saved this email on |^✓ Estimate saved$/.test(m))) === JSON.stringify(['Saved this email on Glen Hartley\'s customer record.', '✓ Estimate saved']), tp);

    // The estimate did not save after the customer was attached: the attach is still told.
    const X = withComms(boot());
    X.noBump = true;
    await open(X, {});
    X.typeIn(typedForGlen);
    X.price();
    X.answers.push((card) => rowId(/Glen Hartley/)(card));
    X.W._saveEstimate = async () => null;
    await X.V2.save();
    const tx = X.toasts();
    ok('a save that did not land still says who it was attached to and what was written, in the old words', tx.indexOf('Attached to Glen Hartley.') !== -1 && tx.indexOf('Saved this email on Glen Hartley\'s customer record.') !== -1 && !tx.some((m) => /^Estimate saved and/.test(m)), tx);
    ok('...the attach first, then the email, once each', JSON.stringify(tx.filter((m) => /^Attached to |^Saved this email on /.test(m))) === JSON.stringify(['Attached to Glen Hartley.', 'Saved this email on Glen Hartley\'s customer record.']), tx);

    // The same when it is a SEND whose save did not land: what was held is still told, when the send ends.
    const U = withComms(boot());
    U.noBump = true;
    await open(U, {});
    U.typeIn(typedForGlen);
    U.price();
    U.answers.push((card) => rowId(/Glen Hartley/)(card));
    U.W._saveEstimate = async () => null;
    const ru = await U.T.sendForSignature();
    const tu = U.toasts();
    ok('a send whose save did not land: nothing sent, and the attach and the email are still told (the hold is closed when the send ends)', ru === 'failed' && U.of('callable').length === 0 && tu.indexOf('Attached to Glen Hartley.') !== -1 && tu.indexOf('Saved this email on Glen Hartley\'s customer record.') !== -1, [ru, tu]);

    // A send whose save THROWS (not just fails): the stage toast is released and the hold is closed all the same.
    const Z = withComms(boot());
    await open(Z, {});
    Z.typeIn(typedForGlen);
    Z.price();
    Z.answers.push((card) => rowId(/Glen Hartley/)(card));
    const realGetEl = Z.env.document.getElementById;
    Z.env.document.getElementById = (id) => { if (id === 'v2saveStatus' && Z.boom) throw new Error('the page went away'); return realGetEl.call(Z.env.document, id); };
    Z.boom = true;
    let thrown = null;
    try { await Z.T.sendForSignature(); } catch (e) { thrown = e; }
    Z.boom = false;
    const nz = Z.toasts().length;
    await Z.W.EmailDrip.onStageChange('L2', 'contacted', 'inspected');
    ok('fixture: the save really threw out of the send', !!thrown && /page went away/.test(String(thrown.message)), String(thrown));
    ok('a send that threw releases the stage-toast hold (the next stage move is told at once, not after 30 s)', Z.toasts().length === nz + 1 && NOTHING.test(Z.toasts()[nz]), Z.toasts().slice(nz));

    // The hold is closed, not just emptied: a later attach OUTSIDE a save is told.
    await open(S, {});   // the plain-Save builder from above, reopened empty
    S.typeIn({ name: 'D. Price', email: 'devon@example.test', phone: '(513) 555-0101', address: '1 Elm St, Dayton, OH 45402' });
    S.answers.push(rowId(/Devon Price/));
    const ns = S.toasts().length;
    const picked = await S.V2.pickCustomer();
    ok('"Add customer" after a save has finished: the attach is told right away, not held for a save that is not coming', picked === 'ok' && S.toasts().slice(ns).indexOf('Attached to Devon Price.') !== -1, [picked, S.toasts().slice(ns)]);

    // What is held waits for the save; what is not held is told at once.
    const gated = async (b, fn) => {
      let release = null;
      const gate = new Promise((res) => { release = res; });
      const inner = b.W._saveEstimate;
      b.W._saveEstimate = async (p) => { await gate; return inner(p); };
      const pr = fn();
      await tick(120);   // the save is waiting at the gate by now, whatever the machine is doing
      const mid = b.toasts().slice();
      release();
      await pr;
      return { mid, all: b.toasts() };
    };
    const H = withComms(boot());
    await open(H, {});
    H.typeIn(typedForGlen);
    H.price();
    H.answers.push((card) => rowId(/Glen Hartley/)(card));
    let g = await gated(H, () => H.V2.save());
    ok('an attach to an existing customer waits for the save (nothing about it while the save is still going)', !g.mid.some((m) => /^Attached to |^Saved this email on /.test(m)) && g.all.indexOf('Estimate saved and attached to Glen Hartley; email added to their record.') !== -1, [g.mid, g.all]);

    const Nw = withComms(boot());
    await open(Nw, {});
    Nw.typeIn(WALKIN);
    Nw.price();
    Nw.answers.push(rowId(/^New customer: Wendy Walkin$/));
    g = await gated(Nw, () => Nw.V2.save());
    ok('a NEW customer is told at once (nothing is written to them after, so there is nothing to wait for)', g.mid.indexOf('New customer Wendy Walkin added and attached.') !== -1, [g.mid, g.all]);

    const OLA = { id: 'L10', firstName: 'Ola', lastName: 'Berg', address: '', email: 'ola@example.test', phone: '513-555-0190' };
    const Ad = withComms(boot({ leads: LEADS.concat([OLA]) }));
    await open(Ad, {});
    Ad.typeIn({ name: 'Ola B', phone: '513.555.0190', email: 'ola@example.test', address: '8 New St, Dayton, OH 45402' });
    Ad.price();
    Ad.answers.push((card) => rowId(/Ola Berg/)(card));
    g = await gated(Ad, () => Ad.T.sendForSignature());   // a signature request also writes the typed address to a customer that has none
    ok('fixture: the address was written to a customer that had none', Ad.writes().some((w) => w[2] && w[2].address === '8 New St, Dayton, OH 45402'), Ad.writes().map((w) => w[2]));
    ok('a written address is told at once; only the attach waits for the save', g.mid.indexOf('Saved this address on Ola Berg\'s customer record.') !== -1 && !g.mid.some((m) => /^Attached to /.test(m)), [g.mid, g.all]);

    // One sentence: the deductible from the record, and "email and phone number" when both were written.
    const NINA = { id: 'L9', firstName: 'Nina', lastName: 'Cho', address: '3 Fir Ln, Dayton, OH 45402', email: '', phone: '', deductibleOrOwedByHO: 1500 };
    const Nn = withComms(boot({ leads: LEADS.concat([NINA]) }));
    await open(Nn, {});
    Nn.typeIn({ name: 'Nina C', email: 'nina.new@example.test', phone: '513.555.0188', address: '3 Fir Ln, Dayton, OH 45402' });
    Nn.price();
    Nn.answers.push((card) => rowId(/Nina Cho/)(card));
    await Nn.V2.save();
    ok('saved, attached, and BOTH the email and the number written: one sentence naming both, with the deductible that came from the record', Nn.toasts().indexOf('Estimate saved and attached to Nina Cho; email and phone number added to their record. Deductible set to $1,500 from the customer record.') !== -1, Nn.toasts());

    // Two notes for the same field (a module that reports the write twice) name it once.
    const Dd = withComms(boot());
    const realSync = Dd.L.syncContact;
    Dd.L.syncContact = async (ctx) => { const r = await realSync(ctx); (r.notes || []).slice().forEach((n) => { if (n.part === 'contact') r.notes.push(Object.assign({}, n)); }); return r; };
    await open(Dd, {});
    Dd.typeIn(typedForGlen);
    Dd.price();
    Dd.answers.push((card) => rowId(/Glen Hartley/)(card));
    await Dd.V2.save();
    ok('the same field reported twice reads once in the one sentence ("email", not "email and email")', Dd.toasts().indexOf('Estimate saved and attached to Glen Hartley; email added to their record.') !== -1, Dd.toasts());
  });

  await section('19. C7: Send for Signature with a new customer: the line says what is happening, and why it stopped (replay 2026-12-14)', async () => {
    // The replay: during a 2.5 s create the line under the button was empty and the button
    // disabled with its text unchanged; after a failed create the line said "Choose the customer
    // who is signing first." (they had chosen one) and the real reason was a toast that is gone in 4 s.
    const NOT_ADDED = 'The customer was not added, so the estimate is not attached yet.';
    const B = boot();
    let release = null;
    B.saveLeadGate = new Promise((res) => { release = res; });
    await open(B, {});
    B.typeIn(WALKIN);
    B.price();
    B.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const p = B.T.sendForSignature();
    await tick(40);
    ok('the create is under way (it has not finished)', B.of('saveLead').length === 1 && !B.st().customer.leadId, [B.of('saveLead').length, B.st().customer]);
    ok('while the customer is being added, the line says so', B.el('v2signStatus').textContent === 'Adding the customer…', B.el('v2signStatus').textContent);
    ok('and nothing was saved or sent yet', B.saves().length === 0 && B.of('callable').length === 0, [B.saves(), B.of('callable')]);
    release();
    const done = await p;
    ok('then the contract goes out, and the line has moved on', done === 'sent' && B.el('v2signStatus').textContent !== 'Adding the customer…' && B.of('callable').length === 1, [done, B.el('v2signStatus').textContent]);

    // The create is refused (a plan limit, the duplicate prompt) or fails: the reason stays on the line.
    const C = boot();
    C.saveLeadRefuses = true;
    await open(C, {});
    C.typeIn(WALKIN);
    C.price();
    C.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const none = await C.T.sendForSignature();
    const line = C.el('v2signStatus').textContent;
    ok('a create that fails: nothing saved, nothing sent', none === 'failed' && C.saves().length === 0 && C.of('callable').length === 0, [none, C.saves(), C.of('callable')]);
    ok('the line gives the real reason, and says nothing was sent', line === NOT_ADDED + ' Nothing was sent.', line);
    ok('and does not tell them to choose a customer they just chose', !/Choose the customer who is signing first/.test(line), line);
    ok('the reason was also a toast, once, and the old "choose" toast is not piled on it', C.toasts().filter((m) => m === NOT_ADDED).length === 1 && !C.toasts().some((m) => m === 'Choose the customer who is signing first.'), C.toasts());
    ok('...and the line is not toasted a second time (it carries "Nothing was sent" for the eye, the toast already said the reason)', C.toasts().filter((m) => m.indexOf(NOT_ADDED) === 0).length === 1 && C.toasts().filter((m) => /Nothing was sent/.test(m)).length === 0, C.toasts());
    ok('the line is shown as an error', C.el('v2signStatus').classList.contains('v2-status-err'), null);

    // Next try: they cancel the card. That is a plain cancel, so the line is the old one (the failure is not remembered).
    C.answers.push('cancel');
    const again = await C.T.sendForSignature();
    ok('a later Cancel on the card says the Cancel sentence, not the old failure', again === 'failed' && C.el('v2signStatus').textContent === 'Choose the customer who is signing first.', [again, C.el('v2signStatus').textContent]);

    // The Save path keeps its own words.
    const D = boot();
    D.saveLeadRefuses = true;
    await open(D, {});
    D.typeIn(WALKIN);
    D.price();
    D.answers.push(rowId(/^New customer: Wendy Walkin$/));
    await D.V2.save();
    ok('Save: unchanged (the line under Save says Not saved, and the reason is the toast)', D.el('v2saveStatus').textContent === 'Not saved. Choose a customer, or save without one.' && D.toasts().indexOf(NOT_ADDED) !== -1, [D.el('v2saveStatus').textContent, D.toasts()]);

    // ...and a slow create under Save does not borrow the send's "Adding the customer…" (Save has its own line).
    const G = boot();
    let releaseG = null;
    G.saveLeadGate = new Promise((res) => { releaseG = res; });
    await open(G, {});
    G.typeIn(WALKIN);
    G.price();
    G.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const pg = G.V2.save();
    await tick(40);
    ok('Save: while the customer is being added, neither line says "Adding the customer…"', G.of('saveLead').length === 1 && G.el('v2saveStatus').textContent !== 'Adding the customer…' && G.el('v2signStatus').textContent !== 'Adding the customer…', [G.el('v2saveStatus').textContent, G.el('v2signStatus').textContent]);
    releaseG();
    await pg;
  });

  await section('20. C9: an email that is not an email is refused before a customer is made for it (replay 2026-12-14)', async () => {
    // The replay: "bad.email@" typed, Send for Signature, New customer: the customer was made with
    // that email on it, and only then the server said "Signer 1 has an invalid email."
    const BAD = Object.assign({}, WALKIN, { email: 'bad.email@' });
    const REFUSAL = 'That email does not look right: bad.email@ - fix it or clear it.';

    const A = boot();
    await open(A, {});
    A.typeIn(BAD);
    A.price();
    A.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const r = await A.T.sendForSignature();
    ok('Send for Signature: refused, no customer made, nothing saved or sent', r === 'failed' && A.of('saveLead').length === 0 && A.saves().length === 0 && A.of('callable').length === 0 && !A.st().customer.leadId, [r, A.of('saveLead').length, A.saves(), A.of('callable').length]);
    ok('the customer card was not even opened', A.cards.length === 0, A.cards.map((c) => c.title));
    ok('the line says which email and what to do, as an error', A.el('v2signStatus').textContent === REFUSAL && A.el('v2signStatus').classList.contains('v2-status-err'), A.el('v2signStatus').textContent);
    ok('and it is toasted once', A.toasts().filter((m) => m === REFUSAL).length === 1, A.toasts());

    const I = boot();
    await open(I, {});
    I.typeIn(BAD);
    I.price();
    const ri = await I.T.sendForSignature({ inPerson: true });
    ok('Sign Now: the same refusal, and no tab was opened for it', ri === 'failed' && I.el('v2signStatus').textContent === REFUSAL && I.of('tab').length === 0 && I.of('saveLead').length === 0, [ri, I.el('v2signStatus').textContent, I.of('tab').length]);

    const M = boot();
    await open(M, {});
    M.typeIn(Object.assign({}, typedForGlenC9(), { email: 'bad.email@' }));
    M.price();
    M.answers.push((card) => rowId(/Glen Hartley/)(card));
    const rm = await M.T.sendForSignature();
    ok('a customer who already exists: the same refusal, nothing written to them, nothing saved', rm === 'failed' && M.el('v2signStatus').textContent === REFUSAL && M.writes().length === 0 && M.saves().length === 0 && M.of('callable').length === 0, [rm, M.writes(), M.saves()]);

    // Spaces around it are not part of it: padded, it is named as it is; only spaces, it is no email at all (not a bad one).
    const Pd = boot();
    await open(Pd, {});
    Pd.typeIn(Object.assign({}, BAD, { email: '  bad.email@  ' }));
    Pd.price();
    const rpd = await Pd.T.sendForSignature();
    ok('a padded bad email: refused, and the line names it without the padding', rpd === 'failed' && Pd.el('v2signStatus').textContent === REFUSAL && Pd.of('saveLead').length === 0, [rpd, Pd.el('v2signStatus').textContent]);
    const Ws = boot();
    await open(Ws, {});
    Ws.typeIn(Object.assign({}, WALKIN, { email: '   ' }));
    Ws.price();
    Ws.answers.push(rowId(/^New customer: Wendy Walkin$/));
    await Ws.T.sendForSignature();
    ok('an email field with only spaces in it is not called a bad email: the card is asked as with no email', Ws.cards.length >= 1 && !/does not look right/.test(Ws.el('v2signStatus').textContent) && !Ws.toasts().some((m) => /does not look right/.test(m)), [Ws.cards.length, Ws.el('v2signStatus').textContent, Ws.toasts()]);

    // Fixed: a good email goes through the same way as before.
    A.typeIn({ email: 'wendy@example.test' });
    A.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const fixed = await A.T.sendForSignature();
    ok('with the email fixed it goes on: customer made with it, request sent', fixed === 'sent' && A.of('saveLead').length === 1 && A.of('saveLead')[0][1].email === 'wendy@example.test' && A.of('callable').length === 1, [fixed, A.of('saveLead').length]);

    // A plain Save still saves; the customer made for it never gets the bad email, and the rep is told.
    const S = boot();
    await open(S, {});
    S.typeIn(BAD);
    S.price();
    S.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const id = await S.V2.save();
    const made = S.of('saveLead')[0] ? S.of('saveLead')[0][1] : {};
    ok('Save: the estimate is saved', !!id && S.saves().length === 1, [id, S.saves()]);
    ok('the new customer is made without the email, and with the rest', made.email === '' && made.phone === BAD.phone && made.address === BAD.address && made.firstName === 'Wendy', made);
    ok('and no later write puts it on the customer', S.writes().every((c) => !c[2] || c[2].email === undefined || c[2].email === ''), S.writes());
    ok('the rep is told the email was left off, and which', S.toasts().indexOf('New customer Wendy Walkin added and attached. The email was left off: bad.email@ does not look right.') !== -1, S.toasts());

    // The module: the create itself drops it, and says what it dropped.
    const L = boot();
    const q = await L.L.createFromTyped({ name: 'Wendy Walkin', email: ' bad.email@ ' });
    ok('createFromTyped: the customer is made without it, and the result names it', !!q && L.of('saveLead')[0][1].email === '' && q.droppedEmail === 'bad.email@', [q, L.of('saveLead')]);
    const g = await L.L.createFromTyped({ name: 'Wendy Walkin', email: 'Wendy@Example.test' });
    ok('a good email is kept as typed and nothing is reported dropped', !!g && L.of('saveLead')[1][1].email === 'Wendy@Example.test' && !g.droppedEmail, [g, L.of('saveLead')[1]]);
  });

  await section('20b. F3: the email check runs again after the customer card and the contact step, with the server\'s rule (final fix F3)', async () => {
    // C9 checked the typed email once, BEFORE the card. A customer attached through the card (or kept through the
    // "Keep the one on record" question) whose RECORD email is malformed was copied into the panel after that check:
    // Send for Signature saved the estimate (the stage moves) and the server refused it late.
    const NIA = { id: 'LX', firstName: 'Nia', lastName: 'Badmail', address: '12 Bay St, Dayton, OH 45402', email: 'n/a@', phone: '513-555-0166' };
    const REFUSAL = 'That email does not look right: n/a@ - fix it or clear it.';
    const withNia = () => { const B = boot(); B.W._leads.push(Object.assign({}, NIA)); const d = Object.assign({}, NIA); delete d.id; B.fs['leads/LX'] = d; return B; };

    const A = withNia();
    await open(A, {});
    A.typeIn({ name: 'Nia B', phone: '513.555.0166' });
    A.price();
    A.answers.push(rowId(/Nia Badmail/));
    const r = await A.T.sendForSignature();
    ok('attached through the card, record email "n/a@": refused, and NOTHING was saved, written or sent', r === 'failed' && A.saves().length === 0 && A.writes().length === 0 && A.of('callable').length === 0, [r, A.saves(), A.writes(), A.of('callable').length]);
    ok('the card was asked once, and they stay attached (the rep chose them)', A.cards.length === 1 && A.st().customer.leadId === 'LX', [A.cards.length, A.st().customer.leadId]);
    ok('the line names the email and says what to do, as an error', A.el('v2signStatus').textContent === REFUSAL && A.el('v2signStatus').classList.contains('v2-status-err'), A.el('v2signStatus').textContent);
    ok('it is toasted once', A.toasts().filter((m) => m === REFUSAL).length === 1, A.toasts());
    const again = await A.T.sendForSignature();
    ok('a second tap is refused the same way, not "busy" (the lock came off)', again === 'failed' && A.of('callable').length === 0 && A.saves().length === 0, [again]);

    const I = withNia();
    await open(I, {});
    I.typeIn({ name: 'Nia B', phone: '513.555.0166' });
    I.price();
    I.answers.push(rowId(/Nia Badmail/));
    const ri = await I.T.sendForSignature({ inPerson: true });
    ok('Sign Now: the same refusal, no signing tab left open, nothing saved', ri === 'failed' && I.el('v2signStatus').textContent === REFUSAL && I.saves().length === 0 && I.of('tab').length === I.of('tab-closed').length, [ri, I.el('v2signStatus').textContent, I.of('tab').length, I.of('tab-closed').length]);

    // The contact step can also bring the record's email back: "Keep the one on record" with a malformed one on record.
    const K = withNia();
    await open(K, { leadId: 'LX' });
    K.typeIn({ email: 'nia.new@example.test' });
    K.price();
    K.answers.push(btnId(/^Keep the one on record$/));
    const rk = await K.T.sendForSignature();
    ok('"Keep the one on record" lands a malformed email in the panel: refused before the save, nothing sent', rk === 'failed' && K.saves().length === 0 && K.of('callable').length === 0 && K.writes().length === 0, [rk, K.saves(), K.of('callable').length, K.writes()]);
    ok('...with the email named on the line', K.el('v2signStatus').textContent === REFUSAL, K.el('v2signStatus').textContent);
    const Y = withNia();
    await open(Y, { leadId: 'LX' });
    Y.typeIn({ email: 'nia.new@example.test' });
    Y.price();
    Y.answers.push(btnId(/^Update customer$/));
    const ry = await Y.T.sendForSignature();
    ok('control: "Update customer" puts the good email on the record and the request goes out to it', ry === 'sent' && Y.of('callable').length === 1 && Y.of('callable')[0][2].signers[0].email === 'nia.new@example.test', [ry, Y.of('callable').map((c) => c[2])]);
    // Mutation check (F3): "Keep the one on record" changes the signer's email, and the request goes to the one that is on record
    // (the server only sends to an email on the customer's record), not to the one that was typed.
    const KG = boot();
    await open(KG, { leadId: 'L1' });
    KG.typeIn({ email: 'devon.typed@example.test' });
    KG.price();
    KG.answers.push(btnId(/^Keep the one on record$/));
    const rkg = await KG.T.sendForSignature();
    const sgk = (KG.of('callable')[0] || [])[2];
    ok('"Keep the one on record" (a good one): the request goes to the email on record, not to the typed one', rkg === 'sent' && !!sgk && same(sgk.signers.map((s) => s.email), ['devon@example.test']) && KG.of('callable')[0][3].refused === false && KG.writes().length === 0, [rkg, sgk, KG.writes(), KG.el('v2signStatus').textContent]);
    ok('...and the line names the address it went to', KG.el('v2signStatus').textContent.indexOf('Sent to devon@example.test') !== -1, KG.el('v2signStatus').textContent);

    // The co-owner: the server refuses "Signer 2 has an invalid email" for anything outside its pattern.
    const COOWNER = 'Co-owner needs a name and an email (or clear both).';
    for (const bad of ['co@', 'co@x', 'co@@x.com', 'co x@y.com', '@x.com', 'co@x.']) {
      const C = boot();
      await open(C, { leadId: 'L1' });
      C.price();
      C.el('v2coName').value = 'Pat Co';
      C.el('v2coEmail').value = bad;
      const rc = await C.T.sendForSignature();
      ok('co-owner email "' + bad + '": refused with the co-owner line, nothing saved, written or sent', rc === 'failed' && C.el('v2signStatus').textContent === COOWNER && C.saves().length === 0 && C.writes().length === 0 && C.of('callable').length === 0, [rc, C.el('v2signStatus').textContent, C.saves(), C.of('callable').length]);
    }
    const CI = boot();
    await open(CI, { leadId: 'L1' });
    CI.price();
    CI.el('v2coName').value = 'Pat Co';
    CI.el('v2coEmail').value = 'co@';
    const rci = await CI.T.sendForSignature({ inPerson: true });
    ok('Sign Now: a co-owner email that is given is checked too (the server refuses it either way); no tab left open', rci === 'failed' && CI.el('v2signStatus').textContent === COOWNER && CI.saves().length === 0 && CI.of('callable').length === 0 && CI.of('tab').length === CI.of('tab-closed').length, [rci, CI.el('v2signStatus').textContent]);
    const CN = boot();
    await open(CN, { leadId: 'L1' });
    CN.price();
    CN.el('v2coName').value = 'Pat Co';
    CN.el('v2coEmail').value = '';
    const rcn = await CN.T.sendForSignature({ inPerson: true });
    ok('control: Sign Now with a co-owner name and NO email is still allowed', rcn === 'opened' || rcn === 'link', [rcn, CN.el('v2signStatus').textContent]);
    const CM = boot();
    await open(CM, { leadId: 'L1' });
    CM.price();
    CM.el('v2coName').value = '';
    CM.el('v2coEmail').value = 'someone@example.test';
    const rcm = await CM.T.sendForSignature();
    ok('control: a co-owner email with no name is still refused', rcm === 'failed' && CM.el('v2signStatus').textContent === COOWNER && CM.of('callable').length === 0, [rcm, CM.el('v2signStatus').textContent]);
    // Mutation checks (F3). A co-owner NAME with no email is refused when the request is sent by email (it is only Sign Now that can
    // do without one, tested above); and on a page without the module the check is the plain "@" one it always was.
    const CE = boot();
    await open(CE, { leadId: 'L1' });
    CE.price();
    CE.el('v2coName').value = 'Pat Co';
    CE.el('v2coEmail').value = '';
    const rce = await CE.T.sendForSignature();
    ok('a co-owner name with no email, sent by email: refused with the co-owner line, nothing saved, written or sent', rce === 'failed' && CE.el('v2signStatus').textContent === COOWNER && CE.saves().length === 0 && CE.writes().length === 0 && CE.of('callable').length === 0, [rce, CE.el('v2signStatus').textContent, CE.saves(), CE.of('callable').length]);
    const NOMOD = async (typed, co) => {
      const X = boot();
      delete X.W.NBDEstimateCustomerLink;
      await open(X, { leadId: 'L1' });
      if (typed !== null) X.typeIn({ email: typed });
      X.price();
      if (co) { X.el('v2coName').value = 'Pat Co'; X.el('v2coEmail').value = co; }
      const r = await X.T.sendForSignature();
      return { X, r, line: X.el('v2signStatus').textContent };
    };
    const REQUIRED_EMAIL = 'Customer email required to send the link — add it in the Customer panel, or use "Present" and Sign Now in person.';
    let nm = await NOMOD('nobody');
    ok('no module on the page: a signer email with no "@" is refused, nothing saved or sent', nm.r === 'failed' && nm.line === REQUIRED_EMAIL && nm.X.saves().length === 0 && nm.X.of('callable').length === 0, [nm.r, nm.line, nm.X.of('callable').length]);
    nm = await NOMOD('a@b');
    ok('no module on the page: only the "@" is asked for, as before, so "a@b" reaches the request (the server judges the rest)', nm.X.of('callable').length === 1 && nm.line !== REQUIRED_EMAIL, [nm.r, nm.line, nm.X.of('callable').length]);
    nm = await NOMOD(null, 'co-no-at');
    ok('no module on the page: a co-owner email with no "@" is refused with the co-owner line, nothing saved or sent', nm.r === 'failed' && nm.line === COOWNER && nm.X.saves().length === 0 && nm.X.of('callable').length === 0, [nm.r, nm.line, nm.X.of('callable').length]);
    nm = await NOMOD(null, 'co@x');
    ok('no module on the page: a co-owner email with an "@" gets past the co-owner check', nm.line !== COOWNER && nm.X.of('callable').length === 1, [nm.r, nm.line, nm.X.of('callable').length]);

    // Valid addresses (plus tags, subdomains, upper case) still go through, for the signer and the co-owner.
    const V = boot();
    await open(V, {});
    V.typeIn(Object.assign({}, WALKIN, { email: 'Wendy+Roofs@mail.eu.example.test' }));
    V.price();
    V.el('v2coName').value = 'Sam Walkin';
    V.el('v2coEmail').value = 'sam.walkin+co@sub.mail.example.test';
    V.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const rv = await V.T.sendForSignature();
    const sg = (V.of('callable')[0] || [])[2];
    ok('plus tags and subdomains pass, signer and co-owner: the request went out to both', rv === 'sent' && !!sg && sg.signers.length === 2 && sg.signers[0].email === 'wendy+roofs@mail.eu.example.test' && sg.signers[1].email === 'sam.walkin+co@sub.mail.example.test', [rv, sg]);

    // The client rule is the server's rule (functions/esign-logic.js EMAIL_RE), on a spread of shapes.
    const EMAIL_RE = require(path.join(ROOT, 'functions', 'esign-logic.js')).EMAIL_RE;
    const shapes = ['a@b.co', 'a+b@c.d.e', 'n/a@', 'x@y', 'x@y.', '@y.com', 'a b@example.test', 'a@b@example.test', 'a@b..c', 'a@.b.c', 'A@B.COM', "o'brien@example.test", 'a@b.c d', '', '  ', 'bad.email@', 'a@b.c ', 'ñ@example.test'];
    const L0 = boot().L;
    const disagree = shapes.filter((x) => !!L0.normEmail(x) !== EMAIL_RE.test(String(x).trim().toLowerCase()));
    ok('normEmail answers like the server\'s EMAIL_RE on ' + shapes.length + ' shapes', disagree.length === 0, disagree);
  });

  await section('20e. F11: a typed email that is not an email is never stored on the saved estimate (final fix F11)', async () => {
    // A plain Save has always saved. It stored whatever was in the Email box as the estimate's customerEmail, so "bad.email@" went
    // onto the estimate, came back into the box on reopen, and was refused again at the next send.
    const BAD = Object.assign({}, WALKIN, { email: 'bad.email@' });

    const A = boot();
    await open(A, {});
    A.typeIn(BAD);
    A.price();
    A.answers.push(btnId(/^Save without a customer$/));
    const ida = await A.V2.save();
    ok('no customer, "Save without a customer": it saves, and the estimate carries no email (the phone and the rest are kept)', !!ida && A.saves().length === 1 && A.saves()[0].customerEmail === '' && A.saves()[0].customerPhone === BAD.phone && A.saves()[0].owner === 'Wendy Walkin', A.saves().map((x) => [x.customerEmail, x.customerPhone, x.owner]));

    const B = boot();
    await open(B, { leadId: 'L1' });
    B.typeIn({ email: 'bad.email@' });
    B.price();
    const idb = await B.V2.save();
    ok('an existing customer, a bad email typed over theirs: it saves, asks nothing, writes nothing to the customer, and the estimate carries no email', !!idb && B.saves().length === 1 && B.saves()[0].customerEmail === '' && B.cards.length === 0 && B.writes().length === 0, [B.saves().map((x) => x.customerEmail), B.cards.map((c) => c.title), B.writes()]);

    const C = boot();
    await open(C, {});
    C.typeIn(BAD);
    C.price();
    C.answers.push(rowId(/^New customer: Wendy Walkin$/));
    const idc = await C.V2.save();
    ok('a new customer made for the save: the estimate carries no email either', !!idc && C.saves().length === 1 && C.saves()[0].customerEmail === '', C.saves().map((x) => x.customerEmail));

    // Saving again after the rep fixes it stores the fixed one; sending to the homeowner saves through the same payload.
    B.typeIn({ email: ' Dev.Fixed@Example.test ' });
    await B.V2.save();
    ok('fixed, and saved again: the (trimmed) email is stored', B.saves().length === 2 && B.saves()[1].customerEmail === 'Dev.Fixed@Example.test', B.saves().map((x) => x.customerEmail));
    const D = boot();
    await open(D, { leadId: 'L1' });
    D.typeIn({ email: 'bad.email@' });
    D.price();
    await D.V2.sendToHomeowner();
    ok('Send to homeowner saves through the same payload: no bad email on the estimate', D.saves().length >= 1 && D.saves().every((x) => x.customerEmail === ''), D.saves().map((x) => x.customerEmail));

    // Controls: good shapes are stored as typed (trimmed), an empty box stays empty, and a page without the module stores what it always stored.
    for (const good of ['a@b.co', 'Wendy+Roofs@mail.eu.example.test', "o'brien@example.test"]) {
      const G = boot();
      await open(G, { leadId: 'L2' });
      G.typeIn({ email: '  ' + good + '  ' });
      G.price();
      G.answers.push(btnId(/^Save on customer$/));
      await G.V2.save();
      ok('control: "' + good + '" is stored as typed', G.saves().length === 1 && G.saves()[0].customerEmail === good, G.saves().map((x) => x.customerEmail));
    }
    const E = boot();
    await open(E, { leadId: 'L2' });
    E.price();
    await E.V2.save();
    ok('control: an empty box stays empty', E.saves().length === 1 && E.saves()[0].customerEmail === '', E.saves().map((x) => x.customerEmail));
    const NM = boot();
    delete NM.W.NBDEstimateCustomerLink;
    await open(NM, {});
    NM.typeIn(BAD);
    NM.price();
    await NM.V2.save();
    ok('control: a page without the module cannot judge the email and stores what it always stored', NM.saves().length === 1 && NM.saves()[0].customerEmail === 'bad.email@', [NM.saves().map((x) => x.customerEmail), NM.of('confirm').length]);
    // Mutation check (F11): an email box that holds no text at all (a draft or a reopened estimate with the key missing, or null) is
    // stored as an empty email, never as the word "undefined" or "null", whether or not the module can judge it.
    for (const [label, blank] of [['undefined', undefined], ['null', null]]) {
      for (const noModule of [true, false]) {
        const Z = boot();
        if (noModule) delete Z.W.NBDEstimateCustomerLink;
        await open(Z, { leadId: 'L2' });
        Z.st().customer.email = blank;
        Z.price();
        await Z.V2.save();
        ok('F11: an email that is ' + label + (noModule ? ' (no module)' : '') + ' is stored as an empty email', Z.saves().length === 1 && Z.saves()[0].customerEmail === '', [Z.saves().map((x) => x.customerEmail), Z.el('v2saveStatus').textContent]);
      }
    }
  });

  await section('20c. F5: a toast that throws while the held ones are told does not strand the Send button or the hold (final fix F5)', async () => {
    // The held toasts ("Attached to ...") are told when a send ends. _holdClose ran FIRST in the finally of
    // sendForSignature, flushed, and only then nulled _held; the Send button and _signBusy were reset after it.
    // A showToast that throws there left the button disabled, the lock on ("busy" for good) and _held set, so
    // every later hold was never closed and its toasts never told.
    const GLEN_TYPED = { name: 'G. Hartley', phone: '513-555-0102' };   // Glen has no email on record: the send is refused after he is attached
    const attachToast = /^Attached to /;
    const B = boot();
    await open(B, {});
    B.typeIn(GLEN_TYPED);
    B.price();
    B.answers.push(rowId(/Glen Hartley/));
    const realToast = B.W.showToast;
    let boom = true;
    B.W.showToast = (m, t) => { if (boom && attachToast.test(String(m))) throw new Error('toast boom'); return realToast(m, t); };
    let r1 = null, thrown = null;
    try { r1 = await B.T.sendForSignature(); } catch (e) { thrown = e; }
    ok('the send is refused (no email on the customer) and the failing toast does not escape it', thrown === null && r1 === 'failed', [String(thrown), r1]);
    ok('the Send button is enabled again', B.el('v2signBtn').disabled === false, B.el('v2signBtn').disabled);
    ok('the lock is off: a second tap is not "busy"', (await B.T.sendForSignature()) !== 'busy');
    ok('the line under the button still says why nothing was sent', /Customer email required/.test(B.el('v2signStatus').textContent), B.el('v2signStatus').textContent);
    ok('nothing was saved or sent meanwhile', B.saves().length === 0 && B.of('callable').length === 0, [B.saves(), B.of('callable').length]);

    // A later send works, and its held toasts are told: the hold was closed, not left open.
    boom = false;
    B.typeIn({ email: 'glen.new@example.test' });
    const r2 = await B.T.sendForSignature();
    ok('a later send goes out (the email is written to the customer first, as always)', r2 === 'sent' && B.of('callable').length === 1, [r2, B.of('callable').length]);
    ok('...and the Send button is enabled after it', B.el('v2signBtn').disabled === false);

    // The hold is closed for later holds too: what a LATER send held is told when that send ends (it used to wait
    // in a hold that nobody closed). The second send writes the typed email to the customer (a held "Saved this
    // email" note), and its save does not land, so the note is told by the close and by nothing else.
    const C = boot();
    await open(C, {});
    C.typeIn(GLEN_TYPED);
    C.price();
    C.answers.push(rowId(/Glen Hartley/));
    const realC = C.W.showToast;
    let boomC = true;
    C.W.showToast = (m, t) => { if (boomC && attachToast.test(String(m))) throw new Error('toast boom'); return realC(m, t); };
    try { await C.T.sendForSignature(); } catch (_) { /* the red run: the throw used to escape */ }
    boomC = false;
    C.typeIn({ email: 'glen.new@example.test' });
    C.W._saveEstimate = async () => null;
    const nC = C.toasts().length;
    const rc = await C.T.sendForSignature();
    ok('a later send that ends early (its save did not land) still tells what it wrote to the customer, once', rc === 'failed' && C.toasts().slice(nC).filter((m) => m === 'Saved this email on Glen Hartley\'s customer record.').length === 1, [rc, C.toasts().slice(nC)]);
    ok('...and its button is enabled', C.el('v2signBtn').disabled === false);

    // The same flush on the Save path (the same function closes its hold).
    const D = boot();
    await open(D, {});
    D.typeIn(GLEN_TYPED);
    D.price();
    D.answers.push(rowId(/Glen Hartley/));
    D.W._saveEstimate = async () => null;   // the save does not land, so what was held is told when the save ends
    const realD = D.W.showToast;
    let boomD = true;
    D.W.showToast = (m, t) => { if (boomD && attachToast.test(String(m))) throw new Error('toast boom'); return realD(m, t); };
    let thrownD = null;
    try { await D.V2.save(); } catch (e) { thrownD = e; }
    ok('Save: a toast that throws while the held ones are told does not escape the save', thrownD === null, String(thrownD));
    boomD = false;
    D.typeIn({ email: 'glen.new@example.test' });
    const nDd = D.toasts().length;
    await D.V2.save();
    ok('Save: the next save tells what it wrote to the customer (its hold was closed)', D.toasts().slice(nDd).filter((m) => m === 'Saved this email on Glen Hartley\'s customer record.').length === 1, D.toasts().slice(nDd));

    // Control: with nothing throwing, the held toasts are told once, in the order they always were.
    const E = boot();
    await open(E, {});
    E.typeIn(GLEN_TYPED);
    E.price();
    E.answers.push(rowId(/Glen Hartley/));
    const rE = await E.T.sendForSignature();
    ok('control: a refusal after the card tells "Attached to ..." once, and the button is enabled', rE === 'failed' && E.toasts().filter((m) => m === 'Attached to Glen Hartley.').length === 1 && E.el('v2signBtn').disabled === false, [rE, E.toasts()]);

    // Mutation checks (F5). (1) The page logs that held toasts were not shown, with the error NAME as text: the sandbox console
    // flattens its arguments with JSON.stringify, which hides an Error's message, so the raw arguments are checked here.
    const G = boot();
    await open(G, {});
    G.typeIn(GLEN_TYPED);
    G.price();
    G.answers.push(rowId(/Glen Hartley/));
    const rawG = [];
    G.env.sandbox.console.warn = (...a) => { rawG.push(a); };
    const realG = G.W.showToast;
    G.W.showToast = (m, t) => { if (attachToast.test(String(m))) throw Object.assign(new Error('Glen Hartley glen.new@example.test 513-555-0102'), { name: 'RangeError' }); return realG(m, t); };
    let thrownG = null;
    try { await G.T.sendForSignature(); } catch (e) { thrownG = e; }
    const loggedG = rawG.filter((a) => /held toasts not shown/.test(String(a[0])));
    ok('F5: the toast that throws is logged once, with the error NAME as text and no error object (no message, no stack)', thrownG === null && loggedG.length === 1 && loggedG[0].every((x) => typeof x === 'string') && loggedG[0].indexOf('RangeError') !== -1, [String(thrownG), loggedG.map((a) => a.map((x) => typeof x))]);

    // (2) A save made INSIDE a send does not end the send's hold: what the card attached is told when the SEND ends, after the
    // send's own refusal, not at the end of the save that ran inside it. (The outermost save or send opens the hold and ends it.)
    const H = boot();
    await open(H, {});
    H.typeIn(Object.assign({ email: 'glen.new@example.test' }, GLEN_TYPED));
    H.price();
    H.answers.push(rowId(/Glen Hartley/));
    H.W._saveEstimate = async () => null;   // the save inside the send does not land
    const rH = await H.T.sendForSignature();
    const tH = H.toasts();
    const iAttached = tH.indexOf('Attached to Glen Hartley.');
    const iRefused = tH.indexOf('The estimate did not save — nothing was sent.');
    ok('F5: the save inside the send failed, and the send says so', rH === 'failed' && iRefused !== -1, [rH, tH]);
    ok('F5: the held "Attached to" is told once, after the send\'s own refusal (when the send ends)', tH.filter((m) => m === 'Attached to Glen Hartley.').length === 1 && iAttached > iRefused, [iAttached, iRefused, tH]);

    // (3) The Send button is released BEFORE the held toasts are told, so nothing a toast does can find Send stuck.
    const J = boot();
    await open(J, {});
    J.typeIn(GLEN_TYPED);
    J.price();
    J.answers.push(rowId(/Glen Hartley/));
    const btnAtToast = [];
    const tapsAtToast = [];
    const realJ = J.W.showToast;
    J.W.showToast = (m, t) => {
      if (attachToast.test(String(m))) { btnAtToast.push(J.el('v2signBtn').disabled); tapsAtToast.push(J.T.sendForSignature()); }   // a tap made while that toast is told
      return realJ(m, t);
    };
    await J.T.sendForSignature();
    const tapped = await Promise.all(tapsAtToast);
    ok('F5: the Send button is already enabled when the held "Attached to" toast is told', btnAtToast.length === 1 && btnAtToast[0] === false, btnAtToast);
    ok('F5: ...and the lock is off too: a tap made then is a send of its own (refused for the missing email), not "busy"', tapped.length === 1 && tapped[0] === 'failed', tapped);
  });

  await section('20d. F8: a malformed main email does not hide a good second one, and a cleared box stays cleared (final fix F8)', async () => {
    // C9 and F3 say "fix it or clear it" for an email that is not an email. Two shapes had no way out: a customer whose main email is
    // "bad@" but whose second email is good (the box was filled with "bad@", the good one was never offered), and a customer whose ONLY
    // email is malformed (the rep cleared the box and the contact step copied the record's text straight back).
    const RAY = { id: 'LR', firstName: 'Ray', lastName: 'Twomail', address: '14 Pine St, Dayton, OH 45402', email: 'bad@', altEmails: ['ray.alt@example.test'], phone: '513-555-0167' };
    const QUIN = { id: 'LQ', firstName: 'Quin', lastName: 'Onlybad', address: '15 Pine St, Dayton, OH 45402', email: 'n/a@', altEmails: [], phone: '513-555-0168' };
    const mk = (lead) => { const X = boot({ leads: LEADS.concat([lead]) }); X.fs['leads/' + lead.id] = Object.assign({}, lead); delete X.fs['leads/' + lead.id].id; return X; };

    // The invalid-main plus valid-second shape: the box opens with the good address, and the request goes to it.
    const A = mk(RAY);
    await open(A, { leadId: 'LR' });
    ok('opened for the customer: the box holds the good second email, not "bad@"', A.st().customer.email === 'ray.alt@example.test' && A.el('v2custEmail').value === 'ray.alt@example.test', [A.st().customer.email, A.el('v2custEmail').value]);
    A.price();
    const ra = await A.T.sendForSignature();
    const sa = (A.of('callable')[0] || [])[2];
    ok('Send for Signature goes to the good second email: no refusal, nothing written to the customer', ra === 'sent' && !!sa && same(sa.signers.map((s) => s.email), ['ray.alt@example.test']) && A.writes().length === 0 && A.cards.length === 0, [ra, sa, A.writes(), A.cards.map((c) => c.title), A.el('v2signStatus').textContent]);

    // The rep types the good second email again by hand: still no question, since it is on the record.
    const A2 = mk(RAY);
    await open(A2, { leadId: 'LR' });
    A2.typeIn({ email: 'Ray.Alt@example.test' });
    A2.price();
    const ra2 = await A2.T.sendForSignature();
    ok('the same address typed by hand is already on the record: no question, no write, the request goes out', ra2 === 'sent' && A2.cards.length === 0 && A2.writes().length === 0, [ra2, A2.cards.map((c) => c.title), A2.writes()]);

    // The malformed-only shape: the box opens with the record's text, the rep clears it, and it stays cleared.
    const REQUIRED = 'Customer email required to send the link — add it in the Customer panel, or use "Present" and Sign Now in person.';
    const Q = mk(QUIN);
    await open(Q, { leadId: 'LQ' });
    ok('opened for a customer whose only email is malformed: the box shows what is on record, so the rep can see it', Q.el('v2custEmail').value === 'n/a@', Q.el('v2custEmail').value);
    Q.typeIn({ email: '' });
    Q.price();
    const rq = await Q.T.sendForSignature();
    ok('cleared, then Send for Signature: the line asks for an email (not "fix it or clear it" again), nothing saved, written or sent',
      rq === 'failed' && Q.el('v2signStatus').textContent === REQUIRED && Q.saves().length === 0 && Q.writes().length === 0 && Q.of('callable').length === 0, [rq, Q.el('v2signStatus').textContent, Q.saves(), Q.writes()]);
    ok('...and the box is still empty, not refilled with the record\'s "n/a@"', Q.el('v2custEmail').value === '' && !Q.st().customer.email, [Q.el('v2custEmail').value, Q.st().customer.email]);
    const rq2 = await Q.T.sendForSignature();
    ok('...so a second tap says the same thing (there is a way out, and it is to add an email)', rq2 === 'failed' && Q.el('v2signStatus').textContent === REQUIRED && Q.el('v2custEmail').value === '', [rq2, Q.el('v2signStatus').textContent]);

    // A plain Save with the box cleared saves, and does not bring the text back.
    const S = mk(QUIN);
    await open(S, { leadId: 'LQ' });
    S.typeIn({ email: '' });
    S.price();
    await S.V2.save();
    ok('Save with the box cleared: it saves, and the saved estimate carries no email', S.saves().length === 1 && S.saves()[0].customerEmail === '' && S.el('v2custEmail').value === '' && S.writes().length === 0, [S.saves().map((x) => x.customerEmail), S.el('v2custEmail').value, S.writes()]);

    // Sign Now (in person) does not need an email, so the cleared box is not a problem there either.
    const P = mk(QUIN);
    await open(P, { leadId: 'LQ' });
    P.typeIn({ email: '' });
    P.price();
    const rp = await P.T.sendForSignature({ inPerson: true });
    ok('Sign Now with the box cleared: it is not refused for an email', rp !== 'failed' && P.el('v2custEmail').value === '', [rp, P.el('v2signStatus').textContent, P.el('v2custEmail').value]);

    // Control: with the malformed text left in the box, the refusal still names it (F3), and a good typed email replaces it.
    const K = mk(QUIN);
    await open(K, { leadId: 'LQ' });
    K.price();
    const rk = await K.T.sendForSignature();
    ok('control: the record\'s malformed email left in the box is still refused, by name', rk === 'failed' && K.el('v2signStatus').textContent === 'That email does not look right: n/a@ - fix it or clear it.' && K.of('callable').length === 0, [rk, K.el('v2signStatus').textContent]);
    K.typeIn({ email: 'quin.new@example.test' });
    K.answers.push(btnId(/^Update customer$/));
    const rk2 = await K.T.sendForSignature();
    ok('control: a good email typed over it goes through (the question is about the malformed one on record)', rk2 === 'sent' && K.of('callable').length === 1 && K.of('callable')[0][2].signers[0].email === 'quin.new@example.test', [rk2, K.cards.map((c) => c.title + ' | ' + c.body)]);

    // Mutation checks (F8). The send's auto-fill takes back only text that is NOT an email: a usable email on the record still
    // fills a box the rep emptied (the oldest behaviour of that step), and a customer picked on the card who has no name and only a
    // malformed email keeps that text in the box, so the rep can see it (the guard clears what the auto-fill itself put there, no more).
    const GC = boot();
    await open(GC, { leadId: 'L1' });
    GC.typeIn({ email: '' });
    GC.price();
    const rgc = await GC.T.sendForSignature();
    const sgc = (GC.of('callable')[0] || [])[2];
    ok('F8: a box the rep emptied, a customer with a good email on record: Send fills it from the record and sends to it', rgc === 'sent' && !!sgc && same(sgc.signers.map((s) => s.email), ['devon@example.test']) && GC.st().customer.email === 'devon@example.test', [rgc, sgc, GC.st().customer.email]);
    const GR = mk(RAY);
    await open(GR, { leadId: 'LR' });
    GR.typeIn({ email: '' });
    GR.price();
    const rgr = await GR.T.sendForSignature();
    const sgr = (GR.of('callable')[0] || [])[2];
    ok('F8: ...and for a customer whose main email is malformed, the good second one fills the emptied box and gets the request', rgr === 'sent' && !!sgr && same(sgr.signers.map((s) => s.email), ['ray.alt@example.test']), [rgr, sgr, GR.el('v2signStatus').textContent]);
    const NIL = { id: 'LZ', firstName: '', lastName: '', address: '16 Pine St, Dayton, OH 45402', email: 'n/a@', altEmails: [], phone: '513-555-0169' };
    const NL = mk(NIL);
    await open(NL, {});
    NL.typeIn({ phone: '513-555-0169' });
    NL.price();
    NL.answers.push(rowId(/16 Pine St/));
    const rnl = await NL.T.sendForSignature({ inPerson: true });
    ok('F8: picked on the card with no name and only a malformed email: the line asks for the name, nothing is saved or sent', rnl === 'failed' && NL.el('v2signStatus').textContent === 'Add the customer name (Customer step) first.' && NL.saves().length === 0 && NL.of('callable').length === 0, [rnl, NL.el('v2signStatus').textContent]);
    ok('F8: ...and the malformed text the card brought is still in the box, not silently emptied', NL.st().customer.email === 'n/a@' && NL.st().customer.leadId === 'LZ', NL.st().customer);
  });

  await section('P. The real card on a small page: text only, and nothing happens until a tap', async () => {
    function tree() {
      const mk = (tag) => {
        const n = { tagName: tag.toUpperCase(), children: [], attrs: {}, className: '', _text: '', listeners: {}, parentNode: null, hidden: false, value: '',
          appendChild(c) { c.parentNode = n; n.children.push(c); return c; },
          removeChild(c) { n.children = n.children.filter((x) => x !== c); c.parentNode = null; return c; },
          setAttribute(k, v) { n.attrs[k] = String(v); }, getAttribute(k) { return Object.prototype.hasOwnProperty.call(n.attrs, k) ? n.attrs[k] : null; },
          addEventListener(t, fn) { (n.listeners[t] = n.listeners[t] || []).push(fn); },
          removeEventListener(t, fn) { n.listeners[t] = (n.listeners[t] || []).filter((f) => f !== fn); },
          querySelectorAll(sel) { const tags = String(sel).split(',').map((t) => t.trim().toUpperCase()); return all(n).slice(1).filter((x) => tags.indexOf(x.tagName) !== -1); },
          focus() { doc.activeElement = n; }, contains(x) { for (let p = x; p; p = p.parentNode) if (p === n) return true; return false; },
        };
        Object.defineProperty(n, 'textContent', { get() { return n._text + n.children.map((c) => c.textContent).join(''); }, set(v) { n._text = String(v); n.children = []; } });
        Object.defineProperty(n, 'innerHTML', { set() { throw new Error('innerHTML is not used by the card'); }, get() { return ''; } });
        return n;
      };
      const doc = { createElement: mk, body: mk('body'), activeElement: null, listeners: {},
        addEventListener(t, fn) { (doc.listeners[t] = doc.listeners[t] || []).push(fn); },
        removeEventListener(t, fn) { doc.listeners[t] = (doc.listeners[t] || []).filter((f) => f !== fn); } };
      return doc;
    }
    const all = (n, out) => { out = out || []; out.push(n); n.children.forEach((c) => all(c, out)); return out; };
    const fire = (n, type, ev) => (n.listeners[type] || []).slice().forEach((fn) => fn(Object.assign({ type, target: n, preventDefault() {}, stopPropagation() {} }, ev || {})));
    const made = [];
    const evil = '<img src=x onerror=alert(1)>';
    const sb = { window: { _leads: LEADS.concat([{ id: 'X1', firstName: evil, lastName: 'Price', phone: '5135550101' }]).map((l) => Object.assign({}, l)), _archivedLeads: ARCHIVED.slice(),
      _saveLead: async (d) => { made.push(d); return 'Lmade'; } }, document: tree(), setTimeout, clearTimeout, Promise, Date };
    sb.window.window = sb.window; sb.window.document = sb.document;
    vm.createContext(sb);
    vm.runInContext(SRC[LINK_FILE], sb, { filename: 'estimate-customer-link.js' });
    const A = sb.window.NBDEstimateCustomerLink;
    const top = () => sb.document.body.children[sb.document.body.children.length - 1];
    const buttons = () => all(top()).filter((n) => n.tagName === 'BUTTON');

    let p = A.suggest({ typed: { name: evil, phone: '(513) 555-0101', address: '2 Oak St' }, allowSkip: true, skipLabel: 'Save without a customer', title: 'Who is this estimate for?' });
    await tick(5);
    let back = top();
    ok('it is a dialog with the title, the heading and the note', !!back && back.getAttribute('role') === 'dialog' && /Who is this estimate for\?/.test(back.textContent) && /Looks like a customer you already have/.test(back.textContent)
      && /Nothing is attached until you choose\./.test(back.textContent), back && back.textContent);
    ok('the matches are buttons, with their reason', buttons().some((b) => /Devon Price/.test(b.textContent) && /Same phone number/.test(b.textContent)) && buttons().some((b) => /Glen Hartley/.test(b.textContent) && /Same address/.test(b.textContent)),
      buttons().map((b) => b.textContent));
    ok('the heading is not a button', !buttons().some((b) => /Looks like a customer/.test(b.textContent)));
    ok('typed and stored text is shown as text, never as markup', back.textContent.indexOf(evil) !== -1 && !all(back).some((n) => n.tagName === 'IMG'));
    ok('the buttons: without a customer, and Cancel', buttons().some((b) => b.textContent === 'Save without a customer') && buttons().some((b) => b.textContent === 'Cancel'), buttons().map((b) => b.textContent));
    // Cancel stays on screen (owner, 2026-12-15): the stylesheet pins the footer row with position: sticky, which only works for the
    // LAST child of the card (the box that scrolls). The Tab trap wraps at the last button, so the order Cancel-last is also the focus order.
    const cardBox = all(back).find((n) => /\becl-dlg\b/.test(n.className));
    const footer = cardBox && cardBox.children[cardBox.children.length - 1];
    ok('the footer row (.ecl-btns) is the last child of the scrolling card, and Cancel is its last button', !!footer && /\becl-btns\b/.test(footer.className)
      && footer.children.length === 2 && footer.children.every((n) => n.tagName === 'BUTTON') && footer.children[1].textContent === 'Cancel', footer && footer.children.map((n) => n.textContent));
    const input = all(back).find((n) => n.tagName === 'INPUT');
    ok('a search field', !!input && input.getAttribute('placeholder') === 'Search your customers');
    input.value = 'caleb';
    fire(input, 'input');
    await tick(5);
    ok('typing in it lists other customers', buttons().some((b) => /Caleb Ross/.test(b.textContent)) && !buttons().some((b) => /Devon Price/.test(b.textContent)), buttons().map((b) => b.textContent));
    input.value = 'zzzz';
    fire(input, 'input');
    await tick(5);
    ok('no hit says so, and the new-customer row stays', /No customer matches that\./.test(top().textContent) && buttons().some((b) => /^New customer: /.test(b.textContent)), top().textContent);
    input.value = '';
    fire(input, 'input');
    await tick(5);
    ok('clearing it brings the matches back', buttons().some((b) => /Devon Price/.test(b.textContent)));
    ok('nothing was created or resolved while looking', made.length === 0);
    fire(buttons().find((b) => /Glen Hartley/.test(b.textContent)), 'click');
    let r = await p;
    ok('a tap on a customer resolves attach with that customer', !!r && r.action === 'attach' && r.id === 'L2' && r.customer && r.customer.lastName === 'Hartley', r);

    p = A.suggest({ typed: { name: 'Wendy Walkin', address: '77 Other St' }, allowSkip: false, title: 'Who is signing?' });
    await tick(5);
    ok('no skip button when skipping is not allowed', !buttons().some((b) => /without a customer/.test(b.textContent)) && buttons().some((b) => b.textContent === 'Cancel'), buttons().map((b) => b.textContent));
    let before = 0;
    fire(buttons().find((b) => /^New customer: Wendy Walkin/.test(b.textContent)), 'click');
    r = await p;
    ok('the new-customer row creates through the customer form, once', made.length === 1 && made[0].firstName === 'Wendy' && made[0].address === '77 Other St' && !!r && r.action === 'create' && r.id === 'Lmade', [made, r]);

    p = A.suggest({ typed: { name: 'Wendy Walkin' }, allowSkip: true, skipLabel: 'Send without a customer', beforeCreate: () => { before++; } });
    await tick(5);
    fire(buttons().find((b) => b.textContent === 'Send without a customer'), 'click');
    r = await p;
    ok('the skip button resolves skip and creates nothing', !!r && r.action === 'skip' && made.length === 1 && before === 0, r);
    p = A.suggest({ typed: { name: 'Wendy Walkin' }, allowSkip: true, skipLabel: 'Save without a customer' });
    await tick(5);
    const said = [];
    (sb.document.listeners.keydown || []).slice().forEach((fn) => fn({ key: 'Escape', preventDefault() { said.push('p'); }, stopPropagation() { said.push('s'); }, stopImmediatePropagation() { said.push('i'); } }));
    r = await p;
    ok('Esc is Cancel: nothing attached, nothing created', !!r && r.action === 'cancel' && made.length === 1, r);
    ok('and that Esc is the card\'s alone: it does not also close the builder under it', said.join('') === 'psi', said);

    // Tab stays inside the card (SK-04): from the last button to the first, and back with Shift.
    p = A.suggest({ typed: { name: 'Wendy Walkin' }, allowSkip: true, skipLabel: 'Save without a customer' });
    await tick(5);
    const focusable = () => all(top()).filter((n) => n.tagName === 'BUTTON' || n.tagName === 'INPUT');
    const tab = (shift) => { let stopped = false; (sb.document.listeners.keydown || []).slice().forEach((fn) => fn({ key: 'Tab', shiftKey: !!shift, preventDefault() { stopped = true; }, stopPropagation() {} })); return stopped; };
    const fl = focusable();
    fl[fl.length - 1].focus();
    ok('Tab from the last control goes to the first', tab(false) === true && sb.document.activeElement === fl[0], fl.length);
    fl[0].focus();
    ok('Shift+Tab from the first control goes to the last', tab(true) === true && sb.document.activeElement === fl[fl.length - 1]);
    fl[0].focus();
    ok('Tab in the middle is left to the browser', tab(false) === false && sb.document.activeElement === fl[0]);
    (sb.document.listeners.keydown || []).slice().forEach((fn) => fn({ key: 'Escape', preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }));
    await p;

    // F4 (final fixes): the card opens with the focus on the card itself (a named dialog, tabindex -1), never on a
    // button at the foot of a long list, so Enter cannot press one nobody can see. Tab goes in to the search box
    // first; Shift+Tab from the card wraps to the last control; Esc and the backdrop are as they were.
    p = A.suggest({ typed: { name: 'Wendy Walkin' }, allowSkip: true, skipLabel: 'Save without a customer' });
    await tick(5);
    const card4 = top();
    const fl4 = focusable();
    ok('F4: focus starts on the card itself, which is a dialog with a name and tabindex -1', sb.document.activeElement === card4 && card4.getAttribute('role') === 'dialog' && card4.getAttribute('tabindex') === '-1' && !!card4.getAttribute('aria-labelledby'), [sb.document.activeElement && sb.document.activeElement.tagName, card4.attrs]);
    ok('...not on a button, in particular not on the first footer button (the skip button)', sb.document.activeElement.tagName !== 'BUTTON' && fl4.every((n) => sb.document.activeElement !== n), sb.document.activeElement.tagName);
    let settled4 = false;
    p.then(() => { settled4 = true; });
    await new Promise((res) => setTimeout(res, 560));   // past the half-second guard against a reflex tap
    // Enter does what Enter does in a browser: it presses the focused button, if there is one.
    const enter = () => { const a = sb.document.activeElement; if (a && a.tagName === 'BUTTON') fire(a, 'click', { isTrusted: true }); };
    enter();
    await tick(5);
    ok('F4: Enter on the freshly opened card does not run "Save without a customer"', settled4 === false && top() === card4, settled4);
    ok('Tab from the card reaches the search box first (in the order of the card: the box, then the rows, then the buttons)', tab(false) === true && sb.document.activeElement === fl4[0] && fl4[0].tagName === 'INPUT', [sb.document.activeElement && sb.document.activeElement.tagName]);
    card4.focus();
    ok('Shift+Tab from the card wraps to the last control, so it cannot leave the dialog', tab(true) === true && sb.document.activeElement === fl4[fl4.length - 1], fl4.length);
    ok('the last control of this card is Cancel, and the one before it the skip button (a tap on either is what the person chose)', fl4[fl4.length - 1].textContent === 'Cancel' && fl4[fl4.length - 2].textContent === 'Save without a customer', fl4.slice(-2).map((n) => n.textContent));
    card4.focus();
    (sb.document.listeners.keydown || []).slice().forEach((fn) => fn({ key: 'Escape', preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }));
    ok('Esc with the focus on the card is still Cancel', (await p).action === 'cancel');
    p = A.suggest({ typed: { name: 'Wendy Walkin' }, allowSkip: true, skipLabel: 'Save without a customer' });
    await tick(5);
    await new Promise((res) => setTimeout(res, 560));
    fire(top(), 'click', { isTrusted: true, target: top() });
    ok('a tap on the backdrop is still Cancel', (await p).action === 'cancel');

    // A reflex double tap on Save: the second tap lands where a row has just appeared (F2).
    const settle = (ms) => new Promise((res) => setTimeout(res, ms));
    p = A.suggest({ typed: { name: 'Devon P', phone: '513.555.0101' }, allowSkip: true, skipLabel: 'Save without a customer' });
    await tick(5);
    const rowNow = () => buttons().find((b) => /Devon Price/.test(b.textContent));
    fire(rowNow(), 'click', { isTrusted: true });
    fire(buttons().find((b) => b.textContent === 'Save without a customer'), 'click', { isTrusted: true });
    fire(top(), 'click', { isTrusted: true, target: top() });
    let settled = false;
    p.then(() => { settled = true; });
    await tick(20);
    ok('real taps in the first moments after the card opens do nothing: the card stays', !settled && !!top() && /Who is this estimate for\?|Looks like a customer/.test(top().textContent), settled);
    await settle(560);
    fire(top(), 'click', { isTrusted: true, target: top() });
    await tick(5);
    ok('the backdrop tap, a moment later, still cancels', (await p).action === 'cancel');
    p = A.suggest({ typed: { name: 'Devon P', phone: '513.555.0101' }, allowSkip: true, skipLabel: 'Save without a customer' });
    await settle(560);
    fire(rowNow(), 'click', { isTrusted: true });
    r = await p;
    ok('a tap once the person has had time to read it attaches', !!r && r.action === 'attach' && r.id === 'L1', r);
    // The second tap of a double tap lands on what the card uncovered (F9): a finger's click is
    // swallowed for a moment after the card closes, a click made by code is not, and then it ends.
    let stopped = 0;
    const ghost = (trusted) => (sb.document.listeners.click || []).slice().forEach((fn) => fn({ type: 'click', isTrusted: trusted, target: sb.document.body, preventDefault() {}, stopPropagation() { stopped++; } }));
    ghost(true);
    ok('a finger\'s second tap right after the card closed does not reach the page behind it', stopped === 1, stopped);
    ghost(false);
    ok('a click made by code still goes through', stopped === 1, stopped);
    await settle(560);
    ghost(true);
    ok('a moment later the page takes taps again, and nothing is left listening', stopped === 1 && !(sb.document.listeners.click || []).length, [stopped, (sb.document.listeners.click || []).length]);
    p = A.suggest({ typed: { name: 'Devon P', phone: '513.555.0101' }, allowSkip: true, skipLabel: 'Save without a customer' });
    await tick(5);
    fire(rowNow(), 'click');   // code, not a finger: a click that is not trusted
    r = await p;
    ok('a click made by code is not held back', !!r && r.action === 'attach', r);
  });

  await section('P2. The card opens at the top, whatever the list below it holds (C1, replay 2026-12-14)', async () => {
    // The card scrolls (.ecl-dlg, overflow-y: auto) and focus goes to the last
    // button, at the bottom of a long list. A browser scrolls to show a focused
    // control unless it is told not to, so the card used to open scrolled to the
    // bottom (scrollTop 1047-1194 at 390x844): the title, the search box and the
    // suggestions were off screen on first view. This small page does what a
    // browser does: focus() moves the nearest scrolling ancestor down to the
    // control, unless { preventScroll: true } is passed.
    const mk = (tag) => {
      const n = { tagName: tag.toUpperCase(), children: [], attrs: {}, className: '', _text: '', listeners: {}, parentNode: null, hidden: false, value: '', scrollTop: 0, focusArgs: [],
        appendChild(c) { c.parentNode = n; n.children.push(c); return c; },
        removeChild(c) { n.children = n.children.filter((x) => x !== c); c.parentNode = null; return c; },
        setAttribute(k, v) { n.attrs[k] = String(v); }, getAttribute(k) { return Object.prototype.hasOwnProperty.call(n.attrs, k) ? n.attrs[k] : null; },
        addEventListener(t, fn) { (n.listeners[t] = n.listeners[t] || []).push(fn); }, removeEventListener() {},
        querySelectorAll(sel) { const tags = String(sel).split(',').map((t) => t.trim().toUpperCase()); return walk(n).slice(1).filter((x) => tags.indexOf(x.tagName) !== -1); },
        contains(x) { for (let p = x; p; p = p.parentNode) if (p === n) return true; return false; },
        focus(o) {
          n.focusArgs.push(o === undefined ? null : o);
          doc.activeElement = n;
          if (o && o.preventScroll === true) return;
          scrollCardFor(n);
        },
      };
      Object.defineProperty(n, 'textContent', { get() { return n._text + n.children.map((c) => c.textContent).join(''); }, set(v) { n._text = String(v); n.children = []; } });
      return n;
    };
    const doc = { createElement: mk, body: mk('body'), activeElement: null, listeners: {},
      addEventListener(t, fn) { (doc.listeners[t] = doc.listeners[t] || []).push(fn); },
      removeEventListener(t, fn) { doc.listeners[t] = (doc.listeners[t] || []).filter((f) => f !== fn); } };
    const walk = (n, out) => { out = out || []; out.push(n); n.children.forEach((c) => walk(c, out)); return out; };
    // A browser scrolls the nearest scrolling box to a focused control: the card (.ecl-dlg) when the control is in it, or,
    // for the card around it (the dialog container), the box inside it. preventScroll: true stops it.
    // The search box sits at the top of the card, so showing it scrolls nothing; a row or button further down does.
    const scrollCardFor = (n) => {
      if (n.tagName === 'INPUT') return;
      for (let p = n; p; p = p.parentNode) { if (/\becl-dlg\b/.test(p.className)) { p.scrollTop = 1100; return; } }
      const inner = walk(n).find((x) => /\becl-dlg\b/.test(x.className));
      if (inner) inner.scrollTop = 1100;
    };
    const crowd = [];
    for (let i = 1; i <= 30; i++) crowd.push({ id: 'Q' + i, firstName: 'Sample', lastName: 'Customer' + i, address: i + ' Example Rd, Mason, OH 45040', phone: '(513) 555-' + String(1000 + i) });
    const sb = { window: { _leads: crowd, _archivedLeads: [], _saveLead: async () => 'Lmade' }, document: doc, setTimeout, clearTimeout, Promise, Date };
    sb.window.window = sb.window; sb.window.document = doc;
    vm.createContext(sb);
    vm.runInContext(SRC[LINK_FILE], sb, { filename: 'estimate-customer-link.js' });
    const A = sb.window.NBDEstimateCustomerLink;
    const top = () => doc.body.children[doc.body.children.length - 1];
    const fire = (n, type, ev) => (n.listeners[type] || []).slice().forEach((fn) => fn(Object.assign({ type, target: n, preventDefault() {}, stopPropagation() {} }, ev || {})));

    // The Estimates-list Assign card: Cancel at the bottom, a long list above it.
    let p = A.suggest({ typed: { name: 'Pat Marlowe', address: '77 Typed Ave, Mason, OH 45040' }, browse: 100, title: 'Assign to a customer', allowSkip: false });
    await tick(5);
    let dlg = walk(top()).find((n) => /\becl-dlg\b/.test(n.className));
    let btns = walk(top()).filter((n) => n.tagName === 'BUTTON');
    ok('the card is long: the customers, then the buttons', btns.length > 30 && /Your customers/.test(top().textContent), btns.length);
    ok('the card opens at the top (title, search and suggestions in view)', !!dlg && dlg.scrollTop === 0, dlg && dlg.scrollTop);
    const focused = walk(top()).filter((n) => n.focusArgs.length);
    ok('something is focused (keyboard and screen reader users start inside the card)', focused.length === 1 && doc.activeElement === focused[0], focused.length);
    ok('and focusing it does not scroll the card', focused.length === 1 && focused[0].focusArgs.every((a) => a && a.preventScroll === true), focused.map((n) => n.focusArgs));
    // F4: what is focused is the card, not Cancel at the foot of the list (off screen: Enter would press it unseen).
    ok('F4: the focused thing is the dialog container itself (tabindex -1), not a button', focused.length === 1 && focused[0] === top() && top().getAttribute('role') === 'dialog' && top().getAttribute('tabindex') === '-1' && focused[0].tagName !== 'BUTTON', [focused.map((n) => n.tagName), top().attrs]);
    ok('F4: no button was focused at all (nothing at the foot of the list took the focus)', btns.every((b) => b.focusArgs.length === 0), btns.filter((b) => b.focusArgs.length).map((b) => b.textContent));
    fire(btns[btns.length - 1], 'click');
    await p;

    // The job-template card, and a card with only a few rows, behave the same.
    p = A.suggest({ typed: { name: 'Pat Marlowe' }, browse: 100, title: 'Who is this estimate for?', allowSkip: true, skipLabel: 'Save without a customer' });
    await tick(5);
    dlg = walk(top()).find((n) => /\becl-dlg\b/.test(n.className));
    ok('the same with a skip button: still at the top', !!dlg && dlg.scrollTop === 0, dlg && dlg.scrollTop);
    // F4: with a skip button ("Create without a customer") Enter must not press it unseen: the focus is the card.
    let settled = false;
    p.then(() => { settled = true; });
    await new Promise((res) => setTimeout(res, 560));   // past the half-second guard against a reflex tap
    const act = doc.activeElement;
    if (act && act.tagName === 'BUTTON') fire(act, 'click', { isTrusted: true });   // what Enter does on a focused button
    await tick(5);
    ok('F4: Enter on the freshly opened card with a skip button does not skip', !settled && doc.activeElement === top() && top().getAttribute('tabindex') === '-1', [settled, doc.activeElement && doc.activeElement.tagName]);
    const tabKey = (shift) => { let stopped = false; (doc.listeners.keydown || []).slice().forEach((fn) => fn({ key: 'Tab', shiftKey: !!shift, preventDefault() { stopped = true; }, stopPropagation() {} })); return stopped; };
    const ctl = top().querySelectorAll('button, input');
    ok('F4: Tab from the card goes to the search box before any row or button', tabKey(false) === true && doc.activeElement === ctl[0] && ctl[0].tagName === 'INPUT', [doc.activeElement && doc.activeElement.tagName]);
    ok('F4: ...and the card is still at the top there (the search box is in view)', !!dlg && dlg.scrollTop === 0, dlg && dlg.scrollTop);
    top().focus({ preventScroll: true });
    ok('F4: Shift+Tab from the card wraps to the last control (Cancel)', tabKey(true) === true && doc.activeElement === ctl[ctl.length - 1] && ctl[ctl.length - 1].textContent === 'Cancel', [doc.activeElement && doc.activeElement.textContent]);
    ok('F4: ...and a person who tabs to Cancel is shown it (the card scrolls to it, as a browser does for a focused control)', !!dlg && dlg.scrollTop > 0, dlg && dlg.scrollTop);
    fire(walk(top()).filter((n) => n.tagName === 'BUTTON').pop(), 'click');
    await p;

    // A browser that ignores the option still ends at the top.
    // (The focused thing is the card since F4, so the browser that ignores the option scrolls for ANY element: the sim
    // does it for every one, a button inside the card or the card around it.)
    const olderMk = doc.createElement;
    doc.createElement = (tag) => { const n = olderMk(tag); n.focus = function () { n.focusArgs.push(null); doc.activeElement = n; scrollCardFor(n); }; return n; };
    p = A.suggest({ typed: { name: 'Pat Marlowe' }, browse: 100, title: 'Assign to a customer' });
    await tick(5);
    dlg = walk(top()).find((n) => /\becl-dlg\b/.test(n.className));
    ok('a browser that ignores the option and scrolls anyway: the card is put back at the top', !!dlg && dlg.scrollTop === 0, dlg && dlg.scrollTop);
    fire(walk(top()).filter((n) => n.tagName === 'BUTTON').pop(), 'click');
    await p;
    doc.createElement = olderMk;
  });

  await section('P3. The card\'s search box is a 44px tap target, the card still fits the screen (C5, replay 2026-12-14), and Cancel stays on screen (owner, 2026-12-15)', async () => {
    const css = read('docs/pro/css/estimate-send.css');
    const search = kit.cssRule(css, '.ecl-search');
    ok('.ecl-search has min-height 44px (it measured 38px, under the tap minimum)', !!search && search['min-height'] === '44px', search);
    ok('...and keeps its space under it', !!search && search.margin === '0 0 10px', search);
    const dlg = kit.cssRule(css, '.ecl-dlg');
    ok('the card is never taller than the screen: it scrolls inside max-height 100dvh - 32px', !!dlg && dlg['overflow-y'] === 'auto' && dlg['max-height'] === 'calc(100dvh - 32px)', dlg);
    const btn = kit.cssRule(css, '.ecl-back .btn');
    ok('the card\'s buttons are 44px as before', !!btn && btn['min-height'] === '44px', btn);
    const foc = kit.cssRule(css, '.ecl-back:focus');
    ok('F4: the card holds the focus when it opens, and draws no ring round the whole screen for it', !!foc && foc.outline === 'none', foc);

    // Cancel stays on screen (owner, 2026-12-15). A long list scrolls inside the card and Cancel used to sit at the very end of it (6463px
    // down a 844px phone). Layout is pinned for real in estimate-customer-card-pinned-cancel-2026-12-15.test.js (Chromium); these are the
    // rules that make it work, so an edit that drops one fails here in a second.
    const foot = kit.cssRule(css, '.ecl-btns');
    ok('Cancel: the footer row sticks to the bottom of the card (position: sticky, bottom: 0, above the rows)', !!foot && foot.position === 'sticky' && foot.bottom === '0' && Number(foot['z-index']) >= 1, foot);
    ok('Cancel: the footer has a solid card-coloured ground, so rows scrolling under it do not show through', !!foot && /^var\(--s\b/.test(foot.background || ''), foot);
    const bandAbove = kit.cssRule(css, '.ecl-btns::before'), bandBelow = kit.cssRule(css, '.ecl-btns::after');
    ok('Cancel: the strips round the footer are pseudo-elements of it (absolute, empty content, edge to edge), not a box-shadow', !!bandAbove && !!bandBelow
      && [bandAbove, bandBelow].every((b) => b.position === 'absolute' && b.content === "''" && b.left === '0' && b.right === '0' && /^var\(--s\b/.test(b.background || ''))
      && !foot['box-shadow'] && !bandAbove['box-shadow'] && !bandBelow['box-shadow'], [foot, bandAbove, bandBelow]);
    // A box-shadow is painted but not hit-testable: a tap on the strip went through to a customer row hidden under it (measured), so the strips are real boxes.
    const row = kit.cssRule(css, '.dlg-row'), box = kit.cssRule(css, '.dlg');
    const padBottom = box && String(box.padding || '').split(/\s+/).filter(Boolean);
    ok('Cancel: the strip above covers the row margin (12px) and the strip below the card padding (18px), as the stylesheet has them today',
      !!bandAbove && !!bandBelow && !!row && !!padBottom && bandAbove.bottom === '100%' && bandBelow.top === '100%'
      && bandAbove.height === row['margin-top'] && bandBelow.height === (padBottom.length >= 3 ? padBottom[2] : padBottom[0]), { above: bandAbove, below: bandBelow, rowMargin: row && row['margin-top'], padding: box && box.padding });
    ok('Cancel: a row tabbed to is scrolled clear of the footer (scroll-padding-bottom on the card is at least 104px)', !!dlg && parseInt(dlg['scroll-padding-bottom'], 10) >= 104 && /px$/.test(dlg['scroll-padding-bottom'] || ''), dlg);
    // Review of the pinned footer (2026-12-15). The strips are boxes of the footer drawn over the rows; with no z-index they also painted over the TOP and BOTTOM of
    // the buttons' keyboard focus ring (a 2px outline, 2px offset: 2 to 4px outside the button), which the browser suite pins with pixels. Negative = behind the footer's
    // own content, still above the rows (the footer is a stacking context: sticky with z-index >= 1, pinned just above).
    ok('Cancel: the strips sit behind the footer\'s own buttons (z-index: -1), so they do not paint over the buttons\' focus ring', !!bandAbove && !!bandBelow && bandAbove['z-index'] === '-1' && bandBelow['z-index'] === '-1', [bandAbove, bandBelow]);
    // The footer's buttons are already on screen, so focusing one must not scroll the list: scroll-padding-bottom (above) counts them as sitting in the part of the card a
    // focus scrolls away from, and Chromium moved the list about half a screen per Shift+Tab. The same distance, negative, on the buttons cancels that.
    const footBtn = kit.cssRule(css, '.ecl-btns .btn');
    ok('Cancel: a footer button takes a negative scroll-margin-bottom of the same size as the card\'s scroll-padding-bottom (focusing it does not scroll the list)',
      !!footBtn && !!dlg && /^-\d+px$/.test(footBtn['scroll-margin-bottom'] || '') && footBtn['scroll-margin-bottom'] === '-' + dlg['scroll-padding-bottom'], [footBtn, dlg && dlg['scroll-padding-bottom']]);
    const kbBack = kit.cssRule(css, 'html.nbd-kb-open .ecl-back'), kbDlg = kit.cssRule(css, 'html.nbd-kb-open .ecl-dlg');
    ok('Cancel: with the keyboard up the screen follows what is visible (keyboard-viewport.js: --nbd-vv-top, --nbd-vv-h)', !!kbBack && kbBack.top === 'var(--nbd-vv-top, 0px)' && kbBack.bottom === 'auto' && kbBack.height === 'var(--nbd-vv-h, 100%)', kbBack);
    ok('Cancel: ...and the card is capped to it, so the footer ends above the keyboard', !!kbDlg && kbDlg['max-height'] === 'calc(var(--nbd-vv-h, 100dvh) - 16px)', kbDlg);
  });

  await section('21. G3: the unsaved-drafts buttons name their draft, and the status line is not re-told every render (final review, accessibility)', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const KEPT = 'nbd_v2_kept_drafts_v1';
    const kept = (id, label) => ({ id, uid: 'u1', keptAt: 1000, label, wasSaved: false, draft: { customer: { name: label }, scope: [] } });

    // The builder's list: each Open and Delete carries a name that says WHICH draft (a screen reader reads the label, not "Open" six times).
    const B = boot();
    B.store[KEPT] = JSON.stringify([kept('k1', 'Wendy Walkin'), kept('k2', ''), kept('k3', evil)]);
    await B.V2.showKeptDrafts();
    const list = B.cards[0] || { rows: [] };
    ok('G3: three drafts, one row each, Open and Delete on every row', B.cards.length === 1 && list.rows.length === 3 && list.rows.every((r) => r.acts.length === 2 && r.acts[0].label === 'Open' && r.acts[1].label === 'Delete'), list.rows);
    ok('G3: each Open and Delete is named for its draft: "Open draft: <label>", "Delete draft: <label>"', list.rows[0].acts[0].aria === 'Open draft: Wendy Walkin' && list.rows[0].acts[1].aria === 'Delete draft: Wendy Walkin', list.rows[0].acts);
    ok('G3: a draft with no customer is named as the row shows it', list.rows[1].title === 'No customer yet' && list.rows[1].acts[0].aria === 'Open draft: No customer yet' && list.rows[1].acts[1].aria === 'Delete draft: No customer yet', list.rows[1].acts);
    ok('G3: the name is the label as plain text (the card turns it into an attribute, never markup)', list.rows[2].acts[0].aria === 'Open draft: ' + evil && list.rows[2].acts[1].aria === 'Delete draft: ' + evil, list.rows[2].acts);
    ok('G3: the ids are unchanged (open:<id> and del:<id>)', list.rows[0].acts[0].id === 'open:k1' && list.rows[0].acts[1].id === 'del:k1', list.rows[0].acts);

    // The real card: the label becomes an aria-label attribute, set with setAttribute. The visible words stay "Open" and "Delete".
    const mk = (tag) => {
      const n = { tagName: tag.toUpperCase(), children: [], attrs: {}, className: '', _text: '', listeners: {}, parentNode: null, hidden: false, value: '',
        appendChild(c) { c.parentNode = n; n.children.push(c); return c; },
        removeChild(c) { n.children = n.children.filter((x) => x !== c); c.parentNode = null; return c; },
        setAttribute(k, v) { n.attrs[k] = String(v); }, getAttribute(k) { return Object.prototype.hasOwnProperty.call(n.attrs, k) ? n.attrs[k] : null; },
        addEventListener(t, fn) { (n.listeners[t] = n.listeners[t] || []).push(fn); }, removeEventListener() {},
        querySelectorAll() { return []; }, focus() {}, contains() { return false; },
      };
      Object.defineProperty(n, 'textContent', { get() { return n._text + n.children.map((c) => c.textContent).join(''); }, set(v) { n._text = String(v); n.children = []; } });
      Object.defineProperty(n, 'innerHTML', { set() { throw new Error('innerHTML is not used by the card'); }, get() { return ''; } });
      return n;
    };
    const walk = (n, out) => { out = out || []; out.push(n); n.children.forEach((c) => walk(c, out)); return out; };
    const doc = { createElement: mk, body: mk('body'), activeElement: null, addEventListener() {}, removeEventListener() {} };
    const sb = { window: { _leads: [], _archivedLeads: [] }, document: doc, setTimeout, clearTimeout, Promise, Date };
    sb.window.window = sb.window; sb.window.document = doc;
    vm.createContext(sb);
    vm.runInContext(SRC[LINK_FILE], sb, { filename: 'estimate-customer-link.js' });
    const A = sb.window.NBDEstimateCustomerLink;
    const p = A.ask(list);   // the very spec the builder just built
    await tick(5);
    const top = doc.body.children[doc.body.children.length - 1];
    const acts = walk(top).filter((n) => n.tagName === 'BUTTON' && /\becl-act\b/.test(n.className));
    ok('G3: six row buttons (Open and Delete for three drafts)', acts.length === 6, acts.map((b) => b.textContent));
    ok('G3: each one has an aria-label naming its draft, and still reads "Open" or "Delete" on screen', acts.map((b) => b.textContent + '|' + b.getAttribute('aria-label')).join(';') === [
      'Open|Open draft: Wendy Walkin', 'Delete|Delete draft: Wendy Walkin', 'Open|Open draft: No customer yet', 'Delete|Delete draft: No customer yet', 'Open|Open draft: ' + evil, 'Delete|Delete draft: ' + evil].join(';'),
      acts.map((b) => [b.textContent, b.getAttribute('aria-label')]));
    ok('G3: label text from a customer is never markup: no element was made from it', !walk(top).some((n) => n.tagName === 'IMG'));
    ok('G3: the card\'s own buttons ("Close") and a row\'s act without a name have no aria-label', (() => {
      const q = A.ask({ title: 'Plain', rows: [{ id: 'r', title: 'Row', acts: [{ id: 'a', label: 'Go' }] }], buttons: [{ id: 'close', label: 'Close' }] });
      const t2 = doc.body.children[doc.body.children.length - 1];
      const bs = walk(t2).filter((n) => n.tagName === 'BUTTON');
      const none = bs.length === 2 && bs.every((b) => b.getAttribute('aria-label') === null);
      (walk(t2).filter((n) => n.tagName === 'BUTTON').pop().listeners.click || []).forEach((fn) => fn({ type: 'click', isTrusted: false, preventDefault() {}, stopPropagation() {} }));
      return none && !!q;
    })());
    (walk(top).filter((n) => n.tagName === 'BUTTON').pop().listeners.click || []).forEach((fn) => fn({ type: 'click', isTrusted: false, preventDefault() {}, stopPropagation() {} }));
    await p;

    // The status line (role=status) under the header: written only when its words change.
    const count = (nodeFn) => {
      const node = nodeFn();
      const writes = [];
      let cur = node.textContent;
      Object.defineProperty(node, 'textContent', { get() { return cur; }, set(v) { writes.push(String(v)); cur = String(v); }, configurable: true });
      return writes;
    };
    const R = boot();
    await open(R, { leadId: 'L1' });
    await tick(30);
    const first = R.line();
    const writes = count(() => R.el('v2custLinkText'));
    R.V2.setJobMode('insurance'); R.V2.setJobMode('cash'); R.V2.setJobMode('insurance'); R.V2.setJobMode('cash');
    ok('G3: an attached estimate\'s line is "Attached to Devon Price", and four renders that change nothing about the customer write nothing to it', first === 'Attached to Devon Price' && R.line() === first && writes.length === 0, [first, R.line(), writes]);

    const N = boot();
    await open(N, {});
    await tick(30);
    const nWrites = count(() => N.el('v2custLinkText'));
    N.V2.setJobMode('insurance'); N.V2.setJobMode('cash');
    ok('G3: the same for "No customer yet." (two renders, no write)', N.line() === 'No customer yet.' && nWrites.length === 0, [N.line(), nWrites]);
    // A real change is still written, once, and later renders leave it alone.
    N.typeIn({ name: 'Devon P', phone: '513.555.0101' });
    N.answers.push(rowId(/Devon Price/));
    await N.V2.pickCustomer();
    await tick(30);
    N.V2.setJobMode('insurance'); N.V2.setJobMode('cash');
    ok('G3: attaching a customer changes the line, it is written (once for each different text), and never the same text twice in a row', N.line() === 'Attached to Devon Price' && nWrites.length >= 1 && nWrites[nWrites.length - 1] === 'Attached to Devon Price'
      && nWrites.every((w, i) => i === 0 || w !== nWrites[i - 1]), [N.line(), nWrites]);
    ok('G3: the Add customer button still follows the line (hidden once there is a customer)', !N.addShown(), N.addShown());
    // The other direction: a customer that goes away is told, and then left alone.
    N.st().customer.leadId = null; N.st()._cust = null;
    N.V2.setJobMode('insurance'); N.V2.setJobMode('cash');
    ok('G3: back to no customer: the line says so, once', N.line() === 'No customer yet.' && nWrites.filter((w) => w === 'No customer yet.').length === 1 && nWrites.every((w, i) => i === 0 || w !== nWrites[i - 1]), [N.line(), nWrites]);
    ok('G3: the line is still a status region (role=status) in the builder\'s markup', /<span id="v2custLinkText" role="status"><\/span>/.test(SRC['docs/pro/js/estimate-v2-ui.js']));
  });

  console.log('\n══════════════════════════════════════════════════');
  console.log('ESTIMATE CUSTOMER LINK (flow): ' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
}

main().catch((e) => { console.error(e); process.exit(1); });
