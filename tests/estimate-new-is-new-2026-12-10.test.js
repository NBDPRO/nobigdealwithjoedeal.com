#!/usr/bin/env node
/**
 * tests/estimate-new-is-new-2026-12-10.test.js — a NEW estimate is new.
 *
 * Reported live (2026-12-10): "issues with estimates linking to customers …
 * very buggy". The builder kept its last estimate in memory after Close, and
 * "New Estimate" only reset it in two narrow cases, so a new estimate opened
 * on top of the last one: its customer, its lines and its saved id. Saving or
 * sending then rewrote the previous customer's estimate.
 *
 * Owner decisions (2026-12-10):
 *   D3  "+ New Estimate" after a save always starts a blank, separate
 *       estimate, also for the same customer.
 *   D4  Unsaved work is asked about ("Continue it, or start new?"). Starting
 *       new keeps the old one as a draft: nothing silently lost, nothing
 *       silently restored.
 *
 * Behaviour, not source shape: the real estimate-v2-ui.js runs on the real
 * engines in a vm, with a fake _saveEstimate that mirrors the real one's
 * create / update split (as tests/estimate-save-again-2026-11-14.test.js).
 * The dialog itself (estimate-customer-link.js ask) runs on a small DOM tree.
 * Two source pins at the end (the bundle entry and the wizard's one-line hand-off).
 *
 * Autosave still mirrors the builder into nbd_v2_draft_v1 on every repaint
 * (tests/call-to-close-estimate-prefill-2026-11-09.test.js asserts a plain open
 * does). What changed is that the draft says whether it holds UNSAVED WORK
 * (dirty), and only that is ever offered back, by asking.
 *
 * Run: node tests/estimate-new-is-new-2026-12-10.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const kit = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else {
    console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : ''));
    failed++; fails.push(label);
  }
}
async function section(title, fn) {
  console.log('\n' + title);
  try { await fn(); } catch (e) { ok(title + ' — ran', false, e && e.stack); }
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const ts = (ms) => ({ toMillis: () => ms });

const LINK_FILE = 'docs/pro/js/estimate-customer-link.js';
const CALL_FILE = 'docs/pro/js/estimate-call-prefill.js';
const DRAFT_KEY = 'nbd_v2_draft_v1';
const KEPT_KEY = 'nbd_v2_kept_drafts_v1';
const TICKET_KEY = 'nbd_est_draw_return';
const CODE = 'RFG SYN';

// ── a fake page: every id resolves; listeners and children are recorded ──
function makeSandbox(carry) {
  carry = carry || {};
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
    getElementById(id) { if (!byId[id]) { byId[id] = el('div'); byId[id].id = id; } return byId[id]; },
    querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
  const store = carry.store || {};
  const mkStore = (s) => ({ getItem(k) { return Object.prototype.hasOwnProperty.call(s, k) ? s[k] : null; }, setItem(k, v) { s[k] = String(v); }, removeItem(k) { delete s[k]; } });
  const localStorage = mkStore(store);
  const sstore = carry.sstore || {};
  const sessionStorage = mkStore(sstore);
  const location = { origin: 'https://example.test', pathname: '/pro/dashboard.html', search: '', hash: '', href: 'https://example.test/pro/dashboard.html' };
  const logs = [];
  const win = { localStorage, sessionStorage, document, location, innerWidth: 1280 };
  win.window = win;
  win.matchMedia = () => ({ matches: false });
  const rec = (...a) => { logs.push(a.map((x) => (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch (_) { return String(x); } })())).join(' ')); };
  const sandbox = { window: win, document, localStorage, sessionStorage, location, navigator: { userAgent: 'node' },
    console: { log: rec, warn: rec, error: rec, info: rec, debug: rec },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: (s) => String(s) }, URLSearchParams, Event: function (t) { this.type = t; } };
  vm.createContext(sandbox);
  return { win, sandbox, store, sstore, byId, document, logs };
}

const FILES = [
  'docs/pro/js/estimate-config.js', 'docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js',
  'docs/pro/js/product-data.js', 'docs/pro/js/roofivent-catalog.js', 'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js', 'docs/pro/js/estimate-catalog-xactimate.js', 'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/care-plan-discount.js', 'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/estimate-finalization.js',
];
const SRC = {};
FILES.concat(['docs/pro/js/estimate-v2-ui.js', 'docs/pro/js/estimate-entry.js']).forEach((f) => { SRC[f] = read(f); });
if (exists(LINK_FILE)) SRC[LINK_FILE] = read(LINK_FILE);
SRC[CALL_FILE] = read(CALL_FILE);

const LEADS = [
  { id: 'L1', firstName: 'Devon', lastName: 'Price', address: '1 Elm St, Dayton, OH 45402', email: 'devon@example.test', phone: '5135550101' },
  { id: 'L2', firstName: 'Glen', lastName: 'Hartley', address: '2 Oak St, Dayton, OH 45402', email: 'glen@example.test', phone: '5135550102' },
  { id: 'L9', firstName: 'Caleb', lastName: 'Ross', address: '9 Pine St, Dayton, OH 45402', email: 'caleb@example.test', phone: '5135550109' },
];

// One page load. `carry` = { store, sstore, fs } from an earlier boot (a reload
// on the same device: storage and Firestore survive, memory does not).
function boot(carry, opts) {
  carry = carry || {}; opts = opts || {};
  const env = makeSandbox(carry);
  const W = env.win;
  FILES.forEach((f) => vm.runInContext(SRC[f], env.sandbox, { filename: path.basename(f) }));
  env.sandbox.EstimateBuilderV2 = W.EstimateBuilderV2;   // in a browser every window.X is also a bare global
  if (SRC[LINK_FILE] && !opts.noDialog) vm.runInContext(SRC[LINK_FILE], env.sandbox, { filename: 'estimate-customer-link.js' });
  if (opts.callLib) vm.runInContext(SRC[CALL_FILE], env.sandbox, { filename: 'estimate-call-prefill.js' });
  vm.runInContext(SRC['docs/pro/js/estimate-v2-ui.js'], env.sandbox, { filename: 'estimate-v2-ui.js' });
  const calls = [];
  const asked = [];
  const answers = [];
  // The dialog is scripted here (its own behaviour is section P). With no
  // answer queued it resolves like Esc.
  const L = W.NBDEstimateCustomerLink;
  if (L) {
    L.ask = (o) => {
      // The customer cards (step B1, 2026-12-10: "who is this estimate for?"
      // and the contact questions) are another file's subject
      // (estimate-customer-link-flow-2026-12-10). Here the first is answered
      // "without a customer" where that is offered, which is what
      // window.nbdConfirm → true answered before the card replaced that
      // question, else like Esc; a contact question is answered "no" (nothing
      // is written to the customer). Not counted in `asked`.
      if (o && o.kind) {
        if (o.kind === 'contact') return Promise.resolve('no');
        const skip = (o.buttons || []).find((b) => b.id === 'skip');
        return Promise.resolve(skip ? 'skip' : (o.escId !== undefined ? o.escId : null));
      }
      asked.push(o);
      const a = answers.shift();
      if (typeof a === 'function') return a(o);
      return Promise.resolve(a === undefined ? (o && o.escId !== undefined ? o.escId : null) : a);
    };
  }
  const fsStore = carry.fs || {};
  W.db = {};
  W._user = { uid: opts.uid || 'u1' };
  W.doc = (_db, ...segs) => ({ path: segs.join('/') });
  W.getDoc = async (ref) => {
    calls.push(['read', ref.path]);
    if (opts.readMs) await tick(opts.readMs);   // a slow connection; a write made meanwhile shows in the answer, as Firestore's does
    const d = fsStore[ref.path];
    return { exists: () => !!d, data: () => Object.assign({}, d), id: ref.path.split('/').pop() };
  };
  W.setDoc = async (ref, data) => { calls.push(['setDoc', ref.path]); fsStore[ref.path] = JSON.parse(JSON.stringify(data)); };
  W.deleteDoc = async (ref) => { calls.push(['deleteDoc', ref.path]); delete fsStore[ref.path]; };
  W.serverTimestamp = () => 'ts';
  W.showToast = (m, t) => { calls.push(['toast', m, t]); };
  W.nbdConfirm = async (m) => { calls.push(['confirm', m]); return true; };
  W.open = () => null;
  W._estimates = Object.keys(fsStore).filter((k) => /^estimates\//.test(k)).map((k) => fsStore[k]);
  W._leads = LEADS.map((l) => Object.assign({}, l));
  let clock = carry.clock || 1000;
  W._saveEstimate = async (payload) => {
    const editId = W._editingEstimateId || null;
    clock += 10;
    await Promise.resolve();
    const data = JSON.parse(JSON.stringify(payload));
    if (editId) {
      calls.push(['save', { kind: 'update', id: editId, leadId: data.leadId, owner: data.owner }]);
      if (fsStore['estimates/' + editId]) Object.assign(fsStore['estimates/' + editId], data, { updatedAt: ts(clock) });
      W._editingEstimateId = null;
      return editId;
    }
    const id = 'est_' + (Object.keys(fsStore).filter((k) => /^estimates\//.test(k)).length + 1);
    calls.push(['save', { kind: 'create', id, leadId: data.leadId, owner: data.owner }]);
    fsStore['estimates/' + id] = Object.assign({ id, userId: W._user.uid }, data, { createdAt: ts(clock), updatedAt: ts(clock) });
    W._estimates.push(fsStore['estimates/' + id]);
    return id;
  };
  W._functions = {};
  W._httpsCallable = (_f, name) => async (arg) => {
    calls.push(['callable', name, arg]);
    return { data: { ok: true, emailed: true, link: 'https://example.test/pro/esign.html?t=SIGNLINK' + (arg && arg.estimateId) } };
  };
  W.CloseBoard = {
    createFromEstimate: (est) => { calls.push(['deal', est.id]); return { id: 'deal_' + est.id }; },
    getAcceptLink: async (deal) => 'https://example.test/deal/' + deal.id,
    markShared: () => {},
  };
  // As the markup ships them.
  env.document.getElementById('v2shareBox').hidden = true;
  env.document.getElementById('v2saveCopyBtn').hidden = true;
  const V2 = W.EstimateV2UI;
  const B = {
    env, W, V2, T: V2._test, calls, asked, answers, fs: fsStore, store: env.store, sstore: env.sstore,
    st: () => V2.getState(),
    el: (id) => env.document.getElementById(id),
    saves: () => calls.filter((c) => c[0] === 'save').map((c) => c[1]),
    toasts: () => calls.filter((c) => c[0] === 'toast').map((c) => c[1]),
    carry: () => ({ store: env.store, sstore: env.sstore, fs: fsStore, clock: clock + 1000 }),
    kept: () => { try { return JSON.parse(env.store[KEPT_KEY] || '[]'); } catch (_) { return null; } },
    // The autosave slot holds UNSAVED WORK. (Autosave still mirrors a clean
    // estimate there, marked dirty:false; that is never offered back.)
    unsavedInSlot: () => { try { const d = JSON.parse(env.store[DRAFT_KEY] || 'null'); return !!d && d.dirty !== false; } catch (_) { return false; } },
    // The rep prices a small cash job (one real catalog line).
    price: (sqft) => { const s = V2.getState(); s.jobMode = 'cash'; s.measurements.rawSqft = sqft || 2000; if (!s.scope.some((x) => x.code === CODE)) V2.addToScope(CODE); },
    type: (c) => { Object.assign(V2.getState().customer, c); },
    blank: () => {
      const s = V2.getState();
      return !s.customer.name && !s.customer.email && !s.customer.phone && !s.customer.address && !s.customer.leadId && !s.leadId
        && (s.scope || []).length === 0 && !(Number(s.measurements.rawSqft) > 0);
    },
  };
  return B;
}
const open = (B, o) => { B.W.openEstimateV2Builder(o); return tick(15); };
const WALKIN = { name: 'Wendy Walkin', email: 'wendy@example.test', phone: '5135550177', address: '77 Other St, Dayton, OH 45402' };

async function main() {
  const base = boot();
  await section('0. the harness: the real builder on the real engines', async () => {
    ok('the builder loaded', !!(base.V2 && base.T && typeof base.V2.open === 'function'));
    ok('the dialog module loaded (estimate-customer-link.js)', !!base.W.NBDEstimateCustomerLink, 'missing');
    await open(base, { leadId: 'L1' });
    base.price();
    ok('a priced estimate saves', (await base.V2.save()) === 'est_1' && base.saves()[0].kind === 'create', base.saves());
  });

  await section('1. Save, Close, New Estimate: blank, and the next Save CREATES (NC-01, SAD-01, SP-01, V-3)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price();
    const id1 = await B.V2.save();
    const first = JSON.stringify(B.fs['estimates/' + id1]);
    B.V2.close();
    await open(B, {});
    ok('no question: a saved, unchanged estimate is not unsaved work', B.asked.length === 0, B.asked.length);
    ok('the new estimate is blank (no customer, no lines, no size)', B.blank(), B.st().customer);
    ok('the saved-estimate pin is cleared', B.W._v2SavedEstimateId == null && B.W._editingEstimateId == null, [B.W._v2SavedEstimateId, B.W._editingEstimateId]);
    B.type(WALKIN); B.price(3500);
    const id2 = await B.V2.save();
    const s = B.saves();
    ok('the next Save creates a second estimate', s.length === 2 && s[1].kind === 'create' && id2 && id2 !== id1, s);
    ok('the first estimate is untouched', JSON.stringify(B.fs['estimates/' + id1]) === first);
    ok('the first is still the first customer\'s, the second the walk-in\'s', B.fs['estimates/' + id1].owner === 'Devon Price' && B.fs['estimates/' + id2].owner === 'Wendy Walkin');
  });

  await section('2. New estimate for the SAME customer is a second, separate estimate (SAD-02, D3)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price();
    const id1 = await B.V2.save();
    B.V2.close();
    await open(B, { leadId: 'L1' });
    ok('no question', B.asked.length === 0);
    ok('same customer, no lines, no pin', B.st().customer.leadId === 'L1' && B.st().customer.name === 'Devon Price' && B.st().scope.length === 0 && B.W._v2SavedEstimateId == null,
      [B.st().customer, B.st().scope.length, B.W._v2SavedEstimateId]);
    B.price(3600);
    const id2 = await B.V2.save();
    ok('Save makes a second estimate for that customer', id2 !== id1 && B.saves()[1].kind === 'create' && B.saves()[1].leadId === 'L1', B.saves());
    ok('the first keeps its own size', Number(B.fs['estimates/' + id1].raw) === 2000 && Number(B.fs['estimates/' + id2].raw) === 3600, [B.fs['estimates/' + id1].raw, B.fs['estimates/' + id2].raw]);
  });

  await section('3. After a signature send, a new estimate gets a new id and is not refused (SPV-02)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price();
    const id1 = await B.V2.save();
    B.fs['estimates/' + id1].signatureStatus = 'sent';   // as the real handler stamps it
    const first = JSON.stringify(B.fs['estimates/' + id1]);
    B.V2.close();
    await open(B, {});
    B.type(WALKIN); B.price(3000);
    const id2 = await B.V2.save();
    ok('saved, as a new estimate', !!id2 && id2 !== id1 && B.saves()[1].kind === 'create', B.saves());
    ok('nothing was refused', !/out for signature/i.test(B.el('v2saveStatus').textContent), B.el('v2saveStatus').textContent);
    ok('the estimate out for signature is untouched', JSON.stringify(B.fs['estimates/' + id1]) === first);
  });

  await section('4. Reopen a saved estimate, Close, New Estimate: blank, both ids cleared', async () => {
    const seed = boot();
    await open(seed, { leadId: 'L1' });
    seed.price();
    const id1 = await seed.V2.save();
    const B = boot(seed.carry());
    await open(B, { estimateId: id1 });
    ok('reopen loads the saved estimate and pins it', B.st().customer.name === 'Devon Price' && B.st().scope.length === 1 && B.W._v2SavedEstimateId === id1 && B.W._editingEstimateId === id1,
      [B.st().customer.name, B.W._v2SavedEstimateId]);
    ok('reopen asks nothing', B.asked.length === 0);
    const again = await B.V2.save();
    ok('Save on the reopened estimate still UPDATES it', again === id1 && B.saves()[0].kind === 'update', B.saves());
    B.V2.close();
    await open(B, {});
    ok('blank', B.blank(), B.st().customer);
    ok('both ids cleared', B.W._v2SavedEstimateId == null && B.W._editingEstimateId == null, [B.W._v2SavedEstimateId, B.W._editingEstimateId]);
    ok('no question', B.asked.length === 0);
  });

  await section('5. Unsaved work + Build Estimate for another customer: kept as a draft, no question (NC-03, CS-5, SP-02, SADV-03, J-135 A8)', async () => {
    const B = boot();
    await open(B, {});
    B.type(WALKIN); B.price();
    await tick(450);   // the autosave lands
    ok('unsaved work autosaves to the slot', B.unsavedInSlot());
    B.V2.close();
    // 2026-12-30: this used to ask "Continue it, or start new?" over a blank builder
    // (no customer, Insurance on), so Build Estimate looked like it had lost the customer.
    await open(B, { leadId: 'L2' });
    ok('nothing is asked: the estimate for the customer who was tapped is on screen', B.asked.length === 0, B.asked.length);
    const c = B.st().customer;
    ok('only the new customer\'s details are in the estimate', c.leadId === 'L2' && c.name === 'Glen Hartley' && c.email === 'glen@example.test' && c.phone === '5135550102' && c.address === '2 Oak St, Dayton, OH 45402', c);
    ok('none of the earlier lines', B.st().scope.length === 0 && !(B.st().measurements.rawSqft > 0), B.st().scope);
    const kept = B.kept();
    ok('one kept draft, holding the earlier person and lines', kept && kept.length === 1 && kept[0].draft.customer.name === 'Wendy Walkin' && kept[0].draft.scope.length === 1 && kept[0].uid === 'u1' && kept[0].wasSaved === false,
      kept && kept.map((k) => [k.label, k.uid, k.wasSaved]));
    ok('the autosave slot is empty', B.store[DRAFT_KEY] === undefined);
    ok('the rep is told where the draft went', B.toasts().some((t) => /Kept as a draft\. Find it under New Estimate, Unsaved drafts\./.test(t)), B.toasts());
    await tick(450);
    ok('the clean new estimate leaves no unsaved work in the slot', !B.unsavedInSlot(), B.store[DRAFT_KEY]);
    B.price(1800);
    const id = await B.V2.save();
    ok('saving it creates the new customer\'s estimate with their own details', B.saves().length === 1 && B.saves()[0].kind === 'create' && B.fs['estimates/' + id].owner === 'Glen Hartley'
      && B.fs['estimates/' + id].customerEmail === 'glen@example.test' && B.fs['estimates/' + id].leadId === 'L2', B.fs['estimates/' + id] && [B.fs['estimates/' + id].owner, B.fs['estimates/' + id].customerEmail]);

    // New Estimate with nobody named still asks.
    const A = boot();
    await open(A, {});
    A.type(WALKIN); A.price();
    A.V2.close();
    A.answers.push('new');
    await open(A, {});
    const q = A.asked[0] || {};
    ok('New Estimate with nobody named: the question is asked once', A.asked.length === 1, A.asked.length);
    ok('it names the unsaved estimate\'s person', /Wendy Walkin/.test(String(q.body)) && /Continue it, or start new\?/.test(String(q.body)), q.body);
    ok('its buttons are "Continue it" and "Start new"', JSON.stringify((q.buttons || []).map((b) => b.label)) === JSON.stringify(['Continue it', 'Start new']), q.buttons);
    ok('Esc means "Continue it"', q.escId === 'continue', q.escId);
    ok('it says a draft is kept', /keeps this one as a draft on this device/.test(String(q.note)), q.note);

    // Typed for the same person, before their card was picked: theirs, so it is asked about.
    for (const mine of [{ name: 'glen  hartley' }, { name: 'G. Hartley', address: '2 Oak St, Dayton OH 45402' }]) {
      const M = boot();
      await open(M, {});
      M.type(mine); M.price();
      M.V2.close();
      M.answers.push('continue');
      await open(M, { leadId: 'L2' });
      ok('typed for the same customer (' + Object.keys(mine).join(' + ') + '): asked, and nothing is put away', M.asked.length === 1 && M.st().scope.length === 1 && (M.kept() || []).length === 0, [M.asked.length, M.st().customer]);
    }
    // The caller's record is not on this page: a typed name can't be told apart, so ask.
    const U = boot();
    await open(U, {});
    U.type(WALKIN); U.price();
    U.V2.close();
    U.answers.push('continue');
    await open(U, { leadId: 'L-NOT-LOADED' });
    ok('a customer whose record is not loaded: asked', U.asked.length === 1 && U.st().customer.name === 'Wendy Walkin', [U.asked.length, U.st().customer]);
  });

  await section('6. "Continue it" (and Esc) change nothing', async () => {
    for (const how of ['continue', 'esc']) {
      const B = boot();
      await open(B, {});
      B.type(WALKIN); B.price();
      const before = JSON.stringify([B.st().customer, B.st().scope, B.st().measurements]);
      B.V2.close();
      if (how === 'continue') B.answers.push('continue');   // esc: no answer queued → the dialog's escId
      await open(B, {});
      ok(how + ': asked', B.asked.length === 1);
      ok(how + ': the unsaved estimate is exactly as it was', JSON.stringify([B.st().customer, B.st().scope, B.st().measurements]) === before, B.st().customer);
      ok(how + ': still attached to nobody', !B.st().customer.leadId);
      ok(how + ': no draft was kept', (B.kept() || []).length === 0);
    }
    // 2026-12-26: an unsaved estimate for NOBODY (no name, address, phone or email) takes the
    // customer Build Estimate was tapped for. It used to stay on "No customer yet".
    const N = boot();
    await open(N, {});
    N.price();
    N.V2.close();
    N.answers.push('continue');
    await open(N, { leadId: 'L2' });
    ok('nobody\'s draft: the question names the customer it would be for', N.asked.length === 1 && /no customer yet\. Continue it for Glen Hartley, or start new\?/.test(String(N.asked[0].body)), N.asked[0] && N.asked[0].body);
    ok('nobody\'s draft, continued: attached to that customer, lines kept', N.st().customer.leadId === 'L2' && N.st().customer.name === 'Glen Hartley' && N.st().scope.length === 1, [N.st().customer, N.st().scope.length]);
    // A saved estimate with changes keeps its pin when continued.
    const S = boot();
    await open(S, { leadId: 'L1' });
    S.price();
    const id1 = await S.V2.save();
    S.st().measurements.rawSqft = 2600;   // changed after the save
    S.V2.close();
    S.answers.push('continue');
    await open(S, {});
    ok('saved estimate with changes: asked as "unsaved changes to the estimate for …"', S.asked.length === 1 && /unsaved changes to the estimate for Devon Price/.test(String(S.asked[0].body)), S.asked[0] && S.asked[0].body);
    const again = await S.V2.save();
    ok('continued: Save still updates that estimate', again === id1 && S.saves()[1].kind === 'update', S.saves());
    // …and "Start new" on it keeps a draft that will save as a new estimate.
    S.st().measurements.rawSqft = 2800;
    S.V2.close();
    S.answers.push('new');
    await open(S, {});
    ok('start new: blank, pin cleared, draft kept and marked as from a saved estimate', S.blank() && S.W._v2SavedEstimateId == null && S.kept().length === 1 && S.kept()[0].wasSaved === true, [S.blank(), S.W._v2SavedEstimateId, S.kept().length]);
    ok('the saved estimate itself is unchanged by that', Number(S.fs['estimates/' + id1].raw) === 2600, S.fs['estimates/' + id1].raw);
  });

  await section('7. A clean estimate opened for a customer and closed untouched leaves nothing behind (CS-6)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.V2.close();
    await open(B, {});
    ok('no question', B.asked.length === 0, B.asked.length);
    ok('blank, no customer', B.blank(), B.st().customer);
    await tick(450);
    ok('no unsaved work in the autosave slot', !B.unsavedInSlot(), B.store[DRAFT_KEY]);
    const R = boot(B.carry());
    await open(R, {});
    ok('after a reload: still no question, still blank', R.asked.length === 0 && R.blank(), R.st().customer);
  });

  await section('8. The last-viewed customer counts only while its card is open (NC-02, CS-3)', async () => {
    const B = boot();
    B.W._cardDetailLeadId = 'L9';   // the phone job sheet was opened, then closed with Back
    await open(B, {});
    ok('card closed: the new estimate has no customer', B.blank(), B.st().customer);
    B.V2.close();
    B.el('mJobDetail').classList.add('open');
    await open(B, {});
    ok('phone job sheet open: that customer', B.st().customer.leadId === 'L9' && B.st().customer.name === 'Caleb Ross', B.st().customer);
    B.V2.close();
    B.el('mJobDetail').classList.remove('open'); B.el('mJobDetail').hidden = true;
    B.el('cardDetailModal').classList.add('open');
    await open(B, {});
    ok('desktop card open: that customer', B.st().customer.leadId === 'L9', B.st().customer);
    B.V2.close();
    B.el('cardDetailModal').classList.remove('open');
    B.el('mInspection').classList.add('open'); B.el('mInspection').hidden = true;   // closed: hidden again
    await open(B, {});
    ok('inspection closed after use: no customer', B.blank(), B.st().customer);
    // The New Estimate front door (estimate-entry.js) applies the same rule.
    const E = boot();
    vm.runInContext(SRC['docs/pro/js/estimate-entry.js'], E.env.sandbox, { filename: 'estimate-entry.js' });
    const opened = [];
    E.W.openEstimateV2Builder = (o) => { opened.push(o); };
    const startBlank = () => {
      E.W.startNewEstimate();
      const sheet = E.el('est-new-chooser')._kids[0];
      const btn = sheet._kids.find((k) => k._kids.some((x) => x._kids.some((y) => y.textContent === 'Start Blank')));
      btn._on.click[0]();
    };
    E.W._cardDetailLeadId = 'L9';
    startBlank();
    ok('chooser, card closed: Start Blank passes no customer', opened.length === 1 && !opened[0].leadId, opened);
    E.el('mJobDetail').classList.add('open');
    startBlank();
    ok('chooser, card open: Start Blank passes that customer', opened.length === 2 && opened[1].leadId === 'L9', opened);
  });

  await section('9. Link box, signing link and status lines never ride onto another estimate (SP-03, SADV-01, SADV-10)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price();
    const r = await B.V2.sendToHomeowner();
    ok('send to homeowner made a link for the first customer', B.T.lastShare() && /deal_est_1/.test(B.T.lastShare().url) && B.el('v2shareBox').hidden === false && /Link ready/.test(B.el('v2shareStatus').textContent),
      [r, B.el('v2shareStatus').textContent]);
    B.el('v2coName').value = 'Co Owner'; B.el('v2coEmail').value = 'co@example.test';
    B.V2.close();
    await open(B, { leadId: 'L2' });
    ok('new estimate: the link box is hidden and empty', B.el('v2shareBox').hidden === true && B.el('v2shareBox').innerHTML === '', [B.el('v2shareBox').hidden, B.el('v2shareBox').innerHTML]);
    ok('…and nothing is remembered to share', B.T.lastShare() === null);
    ok('…Text does nothing', (await B.T._textShare()) === 'none');
    ok('…the status lines are empty', ['v2shareStatus', 'v2saveStatus', 'v2signStatus', 'v2measureStatus'].every((id) => B.el(id).textContent === ''), ['v2shareStatus', 'v2saveStatus', 'v2signStatus'].map((id) => B.el(id).textContent));
    ok('…the co-owner fields are empty', B.el('v2coName').value === '' && B.el('v2coEmail').value === '');
    // A signing link, then a new estimate.
    B.price();
    const sent = await B.T.sendForSignature();
    ok('send for signature made a signing link', sent === 'sent' && /SIGNLINK/.test(B.T.lastSignLink()), [sent, B.T.lastSignLink && B.T.lastSignLink()]);
    B.V2.close();
    await open(B, {});
    ok('new estimate: no signing link remembered, box hidden and empty', B.T.lastSignLink() === '' && B.el('v2shareBox').hidden === true && B.el('v2shareBox').innerHTML === '', [B.T.lastSignLink(), B.el('v2shareBox').innerHTML]);
    // Reopening ANOTHER saved estimate clears them too.
    B.type(WALKIN); B.price(2400);
    await B.V2.sendToHomeowner();   // the "save without a customer" confirm answers yes in this harness
    ok('(a third estimate was sent)', B.el('v2shareBox').hidden === false && !!B.T.lastShare());
    B.V2.close();
    await open(B, { estimateId: 'est_1' });
    ok('reopen: the other estimate\'s link box is gone', B.el('v2shareBox').hidden === true && B.el('v2shareBox').innerHTML === '' && B.T.lastShare() === null, B.el('v2shareBox').innerHTML);
    ok('reopen: the status lines are empty', ['v2shareStatus', 'v2saveStatus', 'v2signStatus'].every((id) => B.el(id).textContent === ''), ['v2shareStatus', 'v2saveStatus', 'v2signStatus'].map((id) => B.el(id).textContent));
    ok('reopen: it is the first customer\'s estimate', B.st().customer.name === 'Devon Price' && B.W._v2SavedEstimateId === 'est_1');
  });

  await section('10. A draft left in the autosave slot is asked about, never restored first (NC-10)', async () => {
    const slot = (extra) => JSON.stringify(Object.assign({
      mode: 'line-item', tier: 'better', jobMode: 'cash', county: '',
      measurements: { rawSqft: 2100, pitch: 6, waste: 1.15 }, scope: [{ code: CODE, overrides: {} }],
      customer: { name: 'Devon Price', address: '1 Elm St, Dayton, OH 45402', phone: '5135550101', email: 'devon@example.test', leadId: 'L1' },
      savedAt: Date.now() - 2 * 60 * 1000,
    }, extra || {}));
    // "Continue it": loaded after the answer, not before.
    let B = boot({ store: { [DRAFT_KEY]: slot({ uid: 'u1' }) } });
    let release = null;
    B.answers.push(() => new Promise((res) => { release = res; }));
    await open(B, {});
    ok('a two-minute-old draft: the question is asked', B.asked.length === 1 && /Devon Price/.test(String(B.asked[0].body)), B.asked.length);
    ok('…and nothing is restored before the answer', B.blank(), B.st().customer);
    release('continue');
    await tick(15);
    ok('"Continue it" loads the draft', B.st().customer.name === 'Devon Price' && B.st().customer.leadId === 'L1' && B.st().scope.length === 1 && B.st().measurements.rawSqft === 2100, B.st().customer);
    B.V2.close();
    B.answers.push('continue');
    await open(B, {});
    ok('…it is ordinary unsaved work from then on (asked again on the next New)', B.asked.length === 2);
    // "Start new": kept, slot cleared, blank.
    B = boot({ store: { [DRAFT_KEY]: slot({ uid: 'u1' }) } });
    B.answers.push('new');
    await open(B, {});
    ok('"Start new" keeps it as a draft and opens blank', B.blank() && B.kept().length === 1 && B.kept()[0].draft.customer.name === 'Devon Price' && B.store[DRAFT_KEY] === undefined, [B.blank(), B.kept().length]);
    B.V2.close();
    await open(B, {});
    ok('the slot is only looked at on the first open of the page', B.asked.length === 1);
    // An older build's draft has no uid: still this device's work, so asked.
    B = boot({ store: { [DRAFT_KEY]: slot() } });
    await open(B, {});
    ok('a draft with no user on it is asked about too', B.asked.length === 1);
    // Another user's draft on a shared device is never offered.
    B = boot({ store: { [DRAFT_KEY]: slot({ uid: 'someone-else' }) } });
    await open(B, {});
    ok('another user\'s draft is not offered', B.asked.length === 0 && B.blank(), B.asked.length);
    // An old draft gets the same question (no native "Resume…?" confirm).
    B = boot({ store: { [DRAFT_KEY]: slot({ uid: 'u1', savedAt: Date.now() - 3 * 60 * 60 * 1000 }) } });
    B.answers.push('new');
    await open(B, {});
    ok('a three-hour-old draft: same question, no native confirm', B.asked.length === 1 && !B.calls.some((c) => c[0] === 'confirm'), B.calls.filter((c) => c[0] === 'confirm'));
  });

  // 2026-12-27: the blank builder painted under the question autosaved over the
  // stored draft, so a reload (or a closed tab) at the question lost the only copy.
  await section('10b. The stored draft survives until the question is answered', async () => {
    const d = { uid: 'u1', mode: 'line-item', tier: 'better', jobMode: 'cash', county: '', measurements: { rawSqft: 2100, pitch: 6, waste: 1.15 },
      scope: [{ code: CODE, overrides: {} }], customer: { name: 'Devon Price', address: '1 Elm St, Dayton, OH 45402', phone: '', email: '', leadId: 'L1' }, savedAt: Date.now() - 60000 };
    const other = Object.assign({}, d, { customer: { name: 'Glen Hartley', address: '', phone: '', email: '', leadId: 'L2' } });
    const wait = () => new Promise(() => {});   // nobody answers
    const B = boot({ store: { [DRAFT_KEY]: JSON.stringify(d) }, fs: { 'estimate_drafts/u1': { userId: 'u1', draft: other } } });
    B.answers.push(wait);
    await open(B, {});
    await tick(500);   // past the autosave delay
    ok('the question is up and the draft on this device is untouched', B.asked.length === 1 && B.store[DRAFT_KEY] === JSON.stringify(d), B.store[DRAFT_KEY]);
    ok('...and so is the one in the cloud', !B.calls.some((c) => c[0] === 'setDoc') && B.fs['estimate_drafts/u1'].draft.customer.name === 'Glen Hartley');
    const R = boot(B.carry());
    R.answers.push('continue');
    await open(R, {});
    ok('reloaded without answering: asked again, and "Continue it" has all of it', R.asked.length === 1 && R.st().customer.name === 'Devon Price' && R.st().scope.length === 1 && R.st().measurements.rawSqft === 2100, [R.asked.length, R.st().customer]);
    R.V2.updateMeasurement('rawSqft', 2400);
    await tick(500);
    ok('autosave runs again once it is answered', JSON.parse(R.store[DRAFT_KEY]).measurements.rawSqft === 2400, R.store[DRAFT_KEY]);
    // Only a cloud copy: the first blank paint had already set the autosave going.
    const C = boot({ fs: { 'estimate_drafts/u1': { userId: 'u1', draft: d } } });
    C.answers.push(wait);
    await open(C, {});
    await tick(500);
    ok('a cloud draft being asked about is not written over', C.asked.length === 1 && C.fs['estimate_drafts/u1'].draft.customer.name === 'Devon Price' && !C.calls.some((c) => c[0] === 'setDoc'), C.calls.filter((c) => c[0] === 'setDoc'));
  });

  await section('11. A draft for one customer is kept when starting for another, never thrown away (NC-10)', async () => {
    const draft = JSON.stringify({ uid: 'u1', mode: 'line-item', tier: 'better', jobMode: 'cash', county: '', measurements: { rawSqft: 2100, pitch: 6, waste: 1.15 },
      scope: [{ code: CODE, overrides: {} }], customer: { name: 'Devon Price', address: '1 Elm St, Dayton, OH 45402', phone: '', email: '', leadId: 'L1' }, savedAt: Date.now() - 60000 });
    const B = boot({ store: { [DRAFT_KEY]: draft } });
    await open(B, { leadId: 'L2' });
    ok('no question: the builder is on the customer who was tapped', B.asked.length === 0, B.asked[0] && B.asked[0].body);
    ok('the new estimate is the second customer\'s only', B.st().customer.leadId === 'L2' && B.st().customer.name === 'Glen Hartley' && B.st().scope.length === 0, B.st().customer);
    ok('the first customer\'s draft is kept', B.kept().length === 1 && B.kept()[0].draft.customer.leadId === 'L1', B.kept().length);
    // A cross-device copy with no local draft: asked too, not restored silently.
    const R = boot({ fs: { 'estimate_drafts/u1': { userId: 'u1', draft: JSON.parse(draft) } } });
    let release = null;
    R.answers.push(() => new Promise((res) => { release = res; }));
    await open(R, {});
    await tick(15);
    ok('cross-device draft: asked', R.asked.length === 1 && /Devon Price/.test(String(R.asked[0].body)), R.asked.length);
    ok('cross-device draft: nothing restored before the answer', R.blank(), R.st().customer);
    release('continue');
    await tick(15);
    ok('cross-device draft: "Continue it" loads it', R.st().customer.name === 'Devon Price' && R.st().scope.length === 1, R.st().customer);
    // A slow connection: autosave of the blank screen must not overwrite the
    // cross-device copy while it is still being read.
    const S = boot({ fs: { 'estimate_drafts/u1': { userId: 'u1', draft: JSON.parse(draft) } } }, { readMs: 600 });
    S.answers.push('continue');
    await open(S, {});
    await tick(470);   // the blank screen's autosave has run by now
    ok('slow read: the cross-device copy is not written over while it is being read',
      !S.calls.some((c) => c[0] === 'setDoc' && c[1] === 'estimate_drafts/u1') && S.fs['estimate_drafts/u1'].draft.customer.name === 'Devon Price', S.calls.filter((c) => c[0] === 'setDoc'));
    await tick(250);
    ok('slow read: then asked, and "Continue it" loads it', S.asked.length === 1 && S.st().customer.name === 'Devon Price' && S.st().scope.length === 1, [S.asked.length, S.st().customer]);
    // …and a rep who is already typing when the answer comes keeps both.
    const T = boot({ fs: { 'estimate_drafts/u1': { userId: 'u1', draft: JSON.parse(draft) } } }, { readMs: 600 });
    await open(T, {});
    T.type(WALKIN); T.price(); T.V2.updateMeasurement('rawSqft', 2300);
    await tick(700);
    ok('slow read, already typing: not asked, the typing stays', T.asked.length === 0 && T.st().customer.name === 'Wendy Walkin', [T.asked.length, T.st().customer]);
    ok('slow read, already typing: the cross-device estimate is kept as a draft, not lost', T.kept().length === 1 && T.kept()[0].draft.customer.name === 'Devon Price', T.kept().map((k) => k.draft.customer.name));
  });

  await section('12. Only unsaved work in the autosave slot is ever offered; a reload after a save asks nothing (V-07)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price();
    await tick(450);
    ok('unsaved work is in the slot, stamped with the user', B.unsavedInSlot() && JSON.parse(B.store[DRAFT_KEY]).uid === 'u1' && JSON.parse(B.store[DRAFT_KEY]).dirty === true, B.store[DRAFT_KEY] && JSON.parse(B.store[DRAFT_KEY]).uid);
    await B.V2.save();
    ok('the save clears the slot', B.store[DRAFT_KEY] === undefined);
    B.V2.setSearch('ridge'); B.V2.setSearch('');   // repaints, changes nothing
    await tick(450);
    ok('a repaint of the saved estimate leaves no unsaved work in the slot', !B.unsavedInSlot(), B.store[DRAFT_KEY]);
    B.V2.updateMeasurement('rawSqft', 2222);
    await tick(450);
    ok('…one edit after the save: unsaved work again', B.unsavedInSlot());
    B.V2.updateMeasurement('rawSqft', 2000);
    await tick(450);
    ok('…the edit undone: no unsaved work again', !B.unsavedInSlot(), B.store[DRAFT_KEY]);
    B.V2.close();
    const R = boot(B.carry());
    await open(R, {});
    ok('after a reload: no question, blank', R.asked.length === 0 && R.blank(), [R.asked.length, R.st().customer]);
    const id2 = (R.type(WALKIN), R.price(), await R.V2.save());
    ok('…and its Save makes a new estimate, not a duplicate of the old one', R.saves().length === 1 && R.saves()[0].kind === 'create' && R.fs['estimates/' + id2].owner === 'Wendy Walkin', R.saves());
  });

  await section('13. An edit id left by the older builder is never used by this builder\'s save (SADV-04)', async () => {
    const B = boot();
    B.fs['estimates/old1'] = { id: 'old1', userId: 'u1', owner: 'Jordan Avery', leadId: 'L9', grandTotal: 17160, updatedAt: ts(5) };
    B.W._estimates.push(B.fs['estimates/old1']);
    const before = JSON.stringify(B.fs['estimates/old1']);
    B.W._editingEstimateId = 'old1';   // Edit on an older-format estimate, then away
    await open(B, { leadId: 'L1' });
    B.price();
    const id = await B.V2.save();
    ok('Save created a new estimate', !!id && id !== 'old1' && B.saves().length === 1 && B.saves()[0].kind === 'create', B.saves());
    ok('the older estimate is untouched', JSON.stringify(B.fs['estimates/old1']) === before);
    ok('the older builder\'s edit id is put back', B.W._editingEstimateId === 'old1', B.W._editingEstimateId);
    B.st().measurements.rawSqft = 2300;
    const again = await B.V2.save();
    ok('Save again updates THIS builder\'s estimate', again === id && B.saves()[1].kind === 'update' && B.saves()[1].id === id, B.saves());
    ok('…the older one still untouched, its edit id still there', JSON.stringify(B.fs['estimates/old1']) === before && B.W._editingEstimateId === 'old1', B.W._editingEstimateId);
  });

  await section('14. Moved to another customer since this builder opened it: Save again writes nothing (NC-05, SAD-07)', async () => {
    const B = boot();
    await open(B, {});
    B.type(WALKIN); B.price();
    const id = await B.V2.save();
    // Assign from the Estimates list while the builder still holds the old copy.
    Object.assign(B.fs['estimates/' + id], { leadId: 'L1', owner: 'Devon Price', updatedAt: ts(999999) });
    const stored = JSON.stringify(B.fs['estimates/' + id]);
    B.st().measurements.rawSqft = 2500;
    const r = await B.V2.save();
    ok('nothing was written', r === null && B.saves().length === 1 && JSON.stringify(B.fs['estimates/' + id]) === stored, B.saves());
    const msg = B.el('v2saveStatus').textContent;
    ok('the message says it was moved, and what to do', /moved to a different customer since you opened it, so nothing was saved/.test(msg) && /Estimates list/.test(msg) && /Save as copy/.test(msg), msg);
    ok('it does not blame another device', !B.calls.some((c) => c[0] === 'confirm' && /another device/.test(c[1])), B.calls.filter((c) => c[0] === 'confirm'));
    // A reopened estimate that is moved while open is refused too.
    const R = boot(B.carry());
    await open(R, { estimateId: id });
    R.fs['estimates/' + id].leadId = 'L2';
    R.st().measurements.rawSqft = 2700;
    ok('reopened, then moved elsewhere: refused, nothing written', (await R.V2.save()) === null && R.saves().length === 0, R.saves());
    R.st().jobMode = 'cash';
    ok('Send for Signature is refused the same way (it saves first): nothing saved, nothing sent',
      (await R.T.sendForSignature()) === 'failed' && R.saves().length === 0 && !R.calls.some((c) => c[0] === 'callable')
      && /moved to a different customer/.test(R.el('v2signStatus').textContent) && / Nothing was sent\.$/.test(R.el('v2signStatus').textContent), [R.saves(), R.el('v2signStatus').textContent]);
    // The builder's own change of customer is not "moved".
    const O = boot();
    await open(O, {});
    O.type(WALKIN); O.price();
    const oid = await O.V2.save();
    O.st().customer.leadId = 'L2';
    ok('attaching a customer here and saving again still updates', (await O.V2.save()) === oid && O.saves()[1].kind === 'update' && O.fs['estimates/' + oid].leadId === 'L2', O.saves());
    O.st().measurements.rawSqft = 2900;
    ok('…and the save after that too', (await O.V2.save()) === oid && O.saves().length === 3, O.saves());
  });

  await section('15. Draw it on the map and back: the same estimate, measurements applied (V-06)', async () => {
    const seed = boot();
    await open(seed, { leadId: 'L1' });
    seed.price();
    const id = await seed.V2.save();
    const B = boot(seed.carry());
    await open(B, { estimateId: id });
    ok('markDrawTrip is exposed', typeof B.V2.markDrawTrip === 'function');
    B.V2.markDrawTrip();
    ok('the trip leaves a ticket naming the estimate', (() => { try { const t = JSON.parse(B.sstore[TICKET_KEY]); return t.estimateId === id && t.leadId === 'L1' && t.at > 0; } catch (_) { return false; } })(), B.sstore[TICKET_KEY]);
    B.V2.close();
    await open(B, { fromDraw: true, importMeasurements: { rawSqft: 2650, ridgeLf: 40 } });
    ok('no question', B.asked.length === 0);
    ok('still that estimate: customer, lines and pin intact', B.st().customer.name === 'Devon Price' && B.st().customer.leadId === 'L1' && B.st().scope.length === 1 && B.W._v2SavedEstimateId === id, [B.st().customer, B.W._v2SavedEstimateId]);
    ok('the drawing\'s measurements are on it', B.st().measurements.rawSqft === 2650 && B.st().measurements.ridgeLf === 40, B.st().measurements);
    ok('the ticket is used up', B.sstore[TICKET_KEY] === undefined);
    const again = await B.V2.save();
    ok('Save UPDATES that estimate', again === id && B.saves().length === 1 && B.saves()[0].kind === 'update' && Number(B.fs['estimates/' + id].raw) === 2650, B.saves());
    // The page reloaded on the way: the ticket brings the estimate back.
    const T1 = boot(seed.carry());
    await open(T1, { estimateId: id });
    T1.V2.markDrawTrip();
    const T2 = boot(T1.carry());
    await open(T2, { fromDraw: true, importMeasurements: { rawSqft: 3100 } });
    ok('after a reload: the ticket reopens the estimate and applies the measurements', T2.W._v2SavedEstimateId === id && T2.st().customer.leadId === 'L1' && T2.st().scope.length === 1 && T2.st().measurements.rawSqft === 3100,
      [T2.W._v2SavedEstimateId, T2.st().customer, T2.st().measurements.rawSqft]);
    ok('…and the ticket is used up', T2.sstore[TICKET_KEY] === undefined);
    // A stale ticket (over two hours) is ignored.
    const S1 = boot(seed.carry());
    S1.sstore[TICKET_KEY] = JSON.stringify({ estimateId: id, leadId: 'L1', address: '', at: Date.now() - 3 * 60 * 60 * 1000 });
    await open(S1, { fromDraw: true, importMeasurements: { rawSqft: 1900 } });
    ok('a ticket over two hours old is ignored: a new estimate', S1.W._v2SavedEstimateId == null && !S1.st().customer.leadId && S1.st().measurements.rawSqft === 1900, [S1.W._v2SavedEstimateId, S1.st().customer]);
  });

  await section('16. A drawing sent with no trip is a NEW estimate, never the last saved one (V-08)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price();
    const id = await B.V2.save();
    const first = JSON.stringify(B.fs['estimates/' + id]);
    B.V2.close();
    await open(B, { fromDraw: true, importMeasurements: { rawSqft: 2650 }, address: '5 Draw Ln, Dayton, OH 45402' });
    ok('no question (the saved estimate is unchanged)', B.asked.length === 0);
    ok('a blank estimate with the measurements: no customer, no lines, no pin', !B.st().customer.name && !B.st().customer.leadId && B.st().scope.length === 0 && B.W._v2SavedEstimateId == null && B.st().measurements.rawSqft === 2650,
      [B.st().customer, B.W._v2SavedEstimateId, B.st().measurements.rawSqft]);
    ok('the address typed in the Draw tool rides along', B.st().customer.address === '5 Draw Ln, Dayton, OH 45402', B.st().customer.address);
    B.type({ name: 'Wendy Walkin' }); B.price(2650);
    const id2 = await B.V2.save();
    ok('Save makes a new estimate; the first is untouched', id2 !== id && B.saves()[1].kind === 'create' && JSON.stringify(B.fs['estimates/' + id]) === first, B.saves());
    // With unsaved work in the builder, the drawing asks first.
    const U = boot();
    await open(U, {});
    U.type(WALKIN); U.price();
    U.V2.close();
    U.answers.push('continue');
    await open(U, { fromDraw: true, importMeasurements: { rawSqft: 2222 } });
    ok('unsaved work + a drawing: asked; "Continue it" puts the measurements on the unsaved estimate', U.asked.length === 1 && U.st().customer.name === 'Wendy Walkin' && U.st().measurements.rawSqft === 2222, [U.asked.length, U.st().measurements.rawSqft]);
  });

  await section('17. A trip from an UNSAVED estimate comes back to it, customer and work intact (NC-11)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price(); B.type({ phone: '5135550199' });
    B.V2.markDrawTrip();
    ok('the ticket carries the customer and address, no estimate id', (() => { try { const t = JSON.parse(B.sstore[TICKET_KEY]); return !t.estimateId && t.leadId === 'L1' && /1 Elm St/.test(t.address); } catch (_) { return false; } })(), B.sstore[TICKET_KEY]);
    B.V2.close();
    await open(B, { fromDraw: true, importMeasurements: { rawSqft: 2650 } });
    ok('no question', B.asked.length === 0);
    ok('back on the same unsaved estimate', B.st().customer.leadId === 'L1' && B.st().customer.phone === '5135550199' && B.st().scope.length === 1 && B.st().measurements.rawSqft === 2650, [B.st().customer, B.st().scope.length]);
    // Reloaded on the way, nothing autosaved: a new estimate for that customer.
    const T1 = boot();
    await open(T1, { leadId: 'L2' });
    T1.V2.markDrawTrip();
    const T2 = boot({ sstore: T1.sstore, fs: T1.fs });
    await open(T2, { fromDraw: true, importMeasurements: { rawSqft: 2400 } });
    ok('after a reload: a new estimate for the ticket\'s customer, with the measurements', T2.st().customer.leadId === 'L2' && T2.st().customer.name === 'Glen Hartley' && T2.st().measurements.rawSqft === 2400 && T2.W._v2SavedEstimateId == null, T2.st().customer);
    // Starting something else in between drops the trip.
    const D = boot();
    await open(D, { leadId: 'L1' });
    D.V2.markDrawTrip();
    D.V2.close();
    await open(D, { leadId: 'L2' });
    D.V2.close();
    await open(D, { fromDraw: true, importMeasurements: { rawSqft: 2000 } });
    ok('a new estimate started in between drops the trip: the drawing opens a new estimate', !D.st().customer.leadId && D.sstore[TICKET_KEY] === undefined && D.st().measurements.rawSqft === 2000, D.st().customer);
  });

  await section('17b. A trip flag left in memory expires after two hours and belongs to one user (SK-03)', async () => {
    const realNow = Date.now;
    const later = (ms) => { Date.now = () => realNow() + ms; };
    try {
      const A = boot();
      await open(A, { leadId: 'L1' });
      A.price(); A.type({ phone: '5135550199' });
      A.V2.markDrawTrip();
      A.V2.close();
      later(3 * 60 * 60 * 1000);
      A.answers.push('new');
      await open(A, { fromDraw: true, importMeasurements: { rawSqft: 2650 } });
      ok('three hours later a drawing is not applied silently: the unsaved estimate is asked about, and "new" gives a blank one',
        A.asked.length === 1 && !A.st().customer.leadId && !A.st().customer.phone && A.st().scope.length === 0 && A.st().measurements.rawSqft === 2650, [A.asked.length, A.st().customer, A.st().scope.length]);
      Date.now = realNow;

      const B = boot();
      await open(B, { leadId: 'L1' });
      B.price();
      B.V2.markDrawTrip();
      B.V2.close();
      later(60 * 60 * 1000);
      await open(B, { fromDraw: true, importMeasurements: { rawSqft: 2100 } });
      ok('within the two hours it still comes back to the same estimate', B.st().customer.leadId === 'L1' && B.st().scope.length === 1 && B.st().measurements.rawSqft === 2100, B.st().customer);
      Date.now = realNow;

      const C = boot();
      await open(C, { leadId: 'L1' });
      C.price();
      C.V2.markDrawTrip();
      C.V2.close();
      C.W._user = { uid: 'u2' };
      C.answers.push('new');
      await open(C, { fromDraw: true, importMeasurements: { rawSqft: 2300 } });
      ok('another user signed in on this page is asked, and gets a blank estimate, not the first user\'s',
        C.asked.length === 1 && !C.st().customer.leadId && C.st().scope.length === 0 && C.st().measurements.rawSqft === 2300, [C.asked.length, C.st().customer]);
    } finally { Date.now = realNow; }
  });

  await section('17c. The Draw ticket is used only by its own user, within two hours (SK-04)', async () => {
    const seed = boot();
    await open(seed, { leadId: 'L1' });
    seed.price();
    const id = await seed.V2.save();
    const ticket = (extra) => JSON.stringify(Object.assign({ uid: 'u1', estimateId: id, leadId: 'L1', address: '', at: Date.now() }, extra || {}));
    const reload = async (t) => {
      const R = boot(seed.carry());
      R.sstore[TICKET_KEY] = t;
      await open(R, { fromDraw: true, importMeasurements: { rawSqft: 1800 } });
      return R;
    };
    const fresh = await reload(ticket());
    ok('(control) the user\'s own fresh ticket brings the estimate back', fresh.W._v2SavedEstimateId === id && fresh.st().customer.leadId === 'L1' && fresh.st().measurements.rawSqft === 1800, [fresh.W._v2SavedEstimateId, fresh.st().customer]);
    const old = await reload(ticket({ at: Date.now() - 3 * 60 * 60 * 1000 }));
    ok('the user\'s own ticket, three hours old, is ignored: a new estimate', old.W._v2SavedEstimateId == null && !old.st().customer.leadId && old.st().measurements.rawSqft === 1800, [old.W._v2SavedEstimateId, old.st().customer]);
    const foreign = await reload(ticket({ uid: 'someone-else' }));
    ok('another user\'s fresh ticket is ignored: a new estimate', foreign.W._v2SavedEstimateId == null && !foreign.st().customer.leadId && foreign.st().measurements.rawSqft === 1800, [foreign.W._v2SavedEstimateId, foreign.st().customer]);
    const bare = await reload(ticket({ uid: undefined }));
    ok('a ticket with no user on it is ignored too', bare.W._v2SavedEstimateId == null && !bare.st().customer.leadId, [bare.W._v2SavedEstimateId, bare.st().customer]);
  });

  await section('17d. While the question is on screen a second open does nothing; an untouched call-brief estimate is not unsaved work (SK-04)', async () => {
    const slot = JSON.stringify({ uid: 'u1', mode: 'line-item', tier: 'better', jobMode: 'cash', county: '', measurements: { rawSqft: 2100, pitch: 6, waste: 1.15 }, scope: [{ code: CODE, overrides: {} }],
      customer: { name: 'Devon Price', address: '1 Elm St, Dayton, OH 45402', phone: '5135550101', email: 'devon@example.test', leadId: 'L1' }, savedAt: Date.now() - 2 * 60 * 1000 });
    const B = boot({ store: { [DRAFT_KEY]: slot } });
    let release = null;
    B.answers.push(() => new Promise((res) => { release = res; }));
    await open(B, {});
    ok('(the question is up)', B.asked.length === 1 && !!release, B.asked.length);
    B.answers.push('new');
    await open(B, { leadId: 'L2' });
    ok('a second open while it is up asks nothing more and changes nothing', B.asked.length === 1 && B.blank(), [B.asked.length, B.st().customer]);
    release('continue');
    await tick(15);
    ok('the answer still lands on the first open', B.st().customer.name === 'Devon Price' && B.asked.length === 1, [B.st().customer, B.asked.length]);

    const C = boot(null, { callLib: true });
    await open(C, { leadId: 'L1', callPrefill: { callId: 'cube_A9', brief: { v: 1, fields: { jobType: { value: 'cash', quote: 'I will pay myself', conf: 'said' }, workKind: { value: 'repair', quote: 'just fix it', conf: 'said' } },
      scope: { service: { value: 'Flashing repair', quote: 'the flashing' }, mentions: {}, mentionQuotes: {}, saidQuantities: [] }, promises: [], objections: [], people: [], flags: {}, drafts: {} } } });
    await tick(30);
    ok('(the call\'s choices are on)', C.st().workKind === 'repair' && C.T.callPrefill.applied().length > 0, [C.st().workKind, C.T.callPrefill.applied().length]);
    ok('still open and untouched: not unsaved work', C.T.isDirty() === false);
    await open(C, {});
    ok('so a New Estimate asks nothing', C.asked.length === 0, C.asked.length);
  });

  await section('17e. A Draw trip that was never finished is dropped when the builder is entered again: a later Quick Measure import is asked about (B4, repair 2026-12-14)', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.price(); B.type({ phone: '5135550199' });
    B.V2.markDrawTrip();
    B.V2.close();
    ok('(the trip is marked: a ticket is waiting)', !!B.sstore[TICKET_KEY], B.sstore[TICKET_KEY]);
    // The rep never came back from Draw. Later they tap New Estimate and answer "Continue it".
    B.answers.push('continue');
    await open(B, {});
    ok('(asked once; the unsaved estimate stays open)', B.asked.length === 1 && B.st().customer.leadId === 'L1' && B.st().scope.length === 1, [B.asked.length, B.st().customer]);
    ok('entering the builder again with no drawing dropped the trip: no ticket is left', B.sstore[TICKET_KEY] === undefined, B.sstore[TICKET_KEY]);
    B.V2.close();
    // Quick Measure sends a measurement of its own (it is not Draw's way back).
    B.answers.push('new');
    await open(B, { importMeasurements: { rawSqft: 1800 } });
    ok('it is asked about, not put on the old estimate in silence', B.asked.length === 2, B.asked.length);
    ok('"Start new" gives a blank estimate with that measurement; the old one is kept as a draft', !B.st().customer.leadId && !B.st().customer.phone && B.st().scope.length === 0 && B.st().measurements.rawSqft === 1800, [B.st().customer, B.st().scope.length]);

    // "Continue it" to the Quick Measure question still puts it on the unsaved estimate (section 16's rule).
    const C = boot();
    await open(C, { leadId: 'L1' });
    C.price();
    C.V2.markDrawTrip();
    C.V2.close();
    C.answers.push('continue');
    await open(C, {});
    C.V2.close();
    C.answers.push('continue');
    await open(C, { importMeasurements: { rawSqft: 2222 } });
    ok('"Continue it" puts the Quick Measure numbers on the unsaved estimate, after a question', C.asked.length === 2 && C.st().customer.leadId === 'L1' && C.st().measurements.rawSqft === 2222, [C.asked.length, C.st().customer, C.st().measurements.rawSqft]);

    // Controls: the real way back from Draw is untouched. A drawing with the trip live goes to its own estimate, with no question.
    const D = boot();
    await open(D, { leadId: 'L1' });
    D.price();
    D.V2.markDrawTrip();
    D.V2.close();
    await open(D, { fromDraw: true, importMeasurements: { rawSqft: 2650 }, address: '5 Draw Ln, Dayton, OH 45402' });
    ok('(control) the drawing returns to the same estimate with no question', D.asked.length === 0 && D.st().customer.leadId === 'L1' && D.st().scope.length === 1 && D.st().measurements.rawSqft === 2650, [D.asked.length, D.st().customer]);
    ok('(control) and the ticket is used up', D.sstore[TICKET_KEY] === undefined);

    // Mutation check (2026-12-14). The trip waits for its own drawing: only an import with no estimate id and no kept-draft id
    // is that drawing, so an import that arrives by either of the other two doors does not leave the trip armed...
    for (const [how, entry] of [['an estimate id that is not there', { estimateId: 'E-GONE' }], ['a kept-draft id that is not there', { keptDraftId: 'kept-gone' }]]) {
      const E = boot();
      await open(E, { leadId: 'L1' });
      E.price(); E.type({ phone: '5135550199' });
      E.V2.markDrawTrip();
      E.V2.close();
      E.answers.push('continue');
      await open(E, Object.assign({ fromDraw: true, importMeasurements: { rawSqft: 1500 } }, entry));
      ok('an import by ' + how + ' is not the drawing coming back: the trip is dropped (asked ' + E.asked.length + ' time)', E.sstore[TICKET_KEY] === undefined, [E.sstore[TICKET_KEY], E.asked.length]);
      // Mutation check (2026-12-14): the ticket is used up whether the trip was dropped or taken, so the line above cannot tell the two apart.
      // What does: a dropped trip leaves the unsaved estimate to be ASKED about, and a taken one would have landed the drawing on it silently.
      ok('an import by ' + how + ' (marker and all) is asked about like any other: the unsaved estimate is not given the drawing in silence', E.asked.length === 1, E.asked.length);
    }
    // ...and a second open while "Continue it, or start new?" is on screen changes nothing: that answer decides.
    const H = boot();
    await open(H, { leadId: 'L1' });
    H.price(); H.type({ phone: '5135550199' });
    H.V2.close();
    let release = null;
    H.answers.push(() => new Promise((r) => { release = r; }));
    H.W.openEstimateV2Builder({});
    await tick(15);
    ok('(the question is on screen)', H.asked.length === 1 && typeof release === 'function', H.asked.length);
    H.V2.markDrawTrip();
    H.W.openEstimateV2Builder({ leadId: 'L3' });
    await tick(15);
    ok('a second open while the question is on screen asks nothing more and does not touch the trip', H.asked.length === 1 && H.sstore[TICKET_KEY] !== undefined, [H.asked.length, H.sstore[TICKET_KEY]]);
    release('continue');
    await tick(15);

    // D1 (review 2026-12-14): the B4 fix above drops the trip only when ANOTHER entry follows. A Quick Measure import (tools.js) and
    // the real way back from Draw (maps-routing.js _sendToV2) both arrive as open({ importMeasurements }), so with nothing in between the
    // trip was honoured for the Quick Measure and its numbers landed, unasked, on the estimate left behind. Only the Draw tool's own
    // hand-off carries { fromDraw: true }; without it the trip is dropped and an unsaved estimate is asked about (D4).
    const Q = boot();
    await open(Q, { leadId: 'L1' });
    Q.price(); Q.type({ phone: '5135550199' });
    Q.V2.markDrawTrip();
    Q.V2.close();
    Q.answers.push('new');
    await open(Q, { importMeasurements: { rawSqft: 1800 } });
    ok('D1: the rep abandoned a Draw trip; a Quick Measure import with nothing in between is ASKED about', Q.asked.length === 1, Q.asked.length);
    ok('D1: "Start new" gives a blank estimate with that measurement; the old customer, phone and lines did not receive it', !Q.st().customer.leadId && !Q.st().customer.phone && Q.st().scope.length === 0 && Q.st().measurements.rawSqft === 1800, [Q.st().customer, Q.st().scope.length, Q.st().measurements.rawSqft]);
    ok('D1: the abandoned trip is used up (no ticket left)', Q.sstore[TICKET_KEY] === undefined, Q.sstore[TICKET_KEY]);
    ok('D1: and the old estimate was kept as a draft, not lost', Q.kept().length === 1 && !!Q.kept()[0].draft && Q.kept()[0].draft.customer.leadId === 'L1', Q.kept().map((k) => k.label));

    const Q2 = boot();
    await open(Q2, { leadId: 'L1' });
    Q2.price();
    Q2.V2.markDrawTrip();
    Q2.V2.close();
    Q2.answers.push('continue');
    await open(Q2, { importMeasurements: { rawSqft: 2222 } });
    ok('D1: "Continue it" puts the Quick Measure numbers on the unsaved estimate only AFTER the question', Q2.asked.length === 1 && Q2.st().customer.leadId === 'L1' && Q2.st().measurements.rawSqft === 2222, [Q2.asked.length, Q2.st().customer, Q2.st().measurements.rawSqft]);

    // The ticket path (a page reload on the way) too: a Quick Measure import after a reload does not reopen the estimate on the old ticket.
    const R1 = boot();
    await open(R1, { leadId: 'L2' });
    R1.price();
    R1.V2.markDrawTrip();
    const R2 = boot({ sstore: R1.sstore, fs: R1.fs });
    ok('(a ticket is waiting after the reload)', !!R2.sstore[TICKET_KEY], R2.sstore[TICKET_KEY]);
    await open(R2, { importMeasurements: { rawSqft: 2400 } });
    ok('D1: after a reload, a Quick Measure import does not take the ticket: a new estimate with no customer, and the ticket is gone',
      !R2.st().customer.leadId && R2.W._v2SavedEstimateId == null && R2.st().measurements.rawSqft === 2400 && R2.sstore[TICKET_KEY] === undefined, [R2.st().customer, R2.sstore[TICKET_KEY]]);

    // Controls: the Draw tool's own hand-off still returns to the same estimate with no question, in memory and after a reload.
    const C1 = boot();
    await open(C1, { leadId: 'L1' });
    C1.price(); C1.type({ phone: '5135550199' });
    C1.V2.markDrawTrip();
    C1.V2.close();
    await open(C1, { fromDraw: true, importMeasurements: { rawSqft: 2650 }, address: '5 Draw Ln, Dayton, OH 45402' });
    ok('D1 (control) a real Draw return lands on the same customer and lines, no question', C1.asked.length === 0 && C1.st().customer.leadId === 'L1' && C1.st().customer.phone === '5135550199' && C1.st().scope.length === 1 && C1.st().measurements.rawSqft === 2650, [C1.asked.length, C1.st().customer]);
    const S1b = boot();
    await open(S1b, { leadId: 'L2' });
    S1b.price();
    S1b.V2.markDrawTrip();
    const C2 = boot({ sstore: S1b.sstore, fs: S1b.fs });
    await open(C2, { fromDraw: true, importMeasurements: { rawSqft: 2400 } });
    ok('D1 (control) after a reload the Draw tool\'s hand-off takes the ticket: the ticket\'s customer, with the measurements, no question', C2.asked.length === 0 && C2.st().customer.leadId === 'L2' && C2.st().measurements.rawSqft === 2400 && C2.sstore[TICKET_KEY] === undefined, [C2.asked.length, C2.st().customer]);
    // The marker alone is not a key: with no trip armed, a drawing from Draw is asked about like any other unsaved-work open.
    const C3 = boot();
    await open(C3, { leadId: 'L1' });
    C3.price();
    C3.V2.close();
    C3.answers.push('new');
    await open(C3, { fromDraw: true, importMeasurements: { rawSqft: 1700 } });
    ok('D1: a drawing with no trip armed asks about the unsaved estimate (the marker is not a pass)', C3.asked.length === 1 && !C3.st().customer.leadId && C3.st().measurements.rawSqft === 1700, [C3.asked.length, C3.st().customer]);
    // Mutation check (2026-12-14): the marker is exactly `true` and it needs a drawing with it. Neither a marker with nothing to import
    // nor a marker that is merely truthy takes a waiting trip; both end it, and the unsaved estimate is asked about.
    for (const [how, entry] of [['no measurements to import', { fromDraw: true }], ['a marker that is 1, not true', { fromDraw: 1, importMeasurements: { rawSqft: 1600 } }], ['a marker that is the text "true"', { fromDraw: 'true', importMeasurements: { rawSqft: 1600 } }]]) {
      const F = boot();
      await open(F, { leadId: 'L1' });
      F.price(); F.type({ phone: '5135550199' });
      F.V2.markDrawTrip();
      F.V2.close();
      F.answers.push('new');
      await open(F, entry);
      ok('D1: ' + how + ' is not the Draw tool\'s hand-off: the trip is dropped and the unsaved estimate is asked about, not given the drawing', F.asked.length === 1 && F.sstore[TICKET_KEY] === undefined && !F.st().customer.leadId && !F.st().customer.phone, [F.asked.length, F.sstore[TICKET_KEY], F.st().customer]);
    }
  });

  await section('18a. Another user cannot open a kept draft by its id (SK-04)', async () => {
    const K = boot();
    await open(K, {});
    K.type(WALKIN); K.price();
    K.V2.close();
    K.answers.push('new');
    await open(K, {});
    const kept = K.V2.keptDrafts();
    ok('(one kept draft for the first user)', kept.length === 1, kept);
    const O = boot({ store: K.store }, { uid: 'u2' });
    await open(O, { keptDraftId: kept[0].id });
    ok('another user opening it by id gets a blank estimate, not the first user\'s work', O.blank() && O.st().scope.length === 0, O.st().customer);
    const back = boot({ store: K.store });
    ok('and it is still there for its owner', back.V2.keptDrafts().length === 1, back.V2.keptDrafts().length);
  });

  await section('18b. Kept drafts on a phone several people sign in to: kept for their owner, listed to nobody else, never deleted by someone else (owner decision 2026-12-15)', async () => {
    const lift = require('./lib/auth-purge-lift');
    const A = boot();
    await open(A, {});
    A.type(WALKIN); A.price();
    A.V2.close();
    A.answers.push('new');
    await open(A, {});
    const aId = (A.V2.keptDrafts()[0] || {}).id;
    ok('(fixture: A has one kept draft)', !!aId && A.kept().length === 1, A.kept());

    // B signs in on the same phone: the real account switch and purge, on A's storage.
    lift.signIn(A.store, 'u2');
    ok('A\'s draft is still on the phone after B signs in', A.kept() && A.kept().length === 1 && A.kept()[0].id === aId && A.kept()[0].uid === 'u1', A.kept());
    const B = boot({ store: A.store }, { uid: 'u2' });
    ok('B is shown no drafts and no count', B.V2.keptDrafts().length === 0);
    await open(B, { keptDraftId: aId });
    ok('B cannot open A\'s draft by its id (a blank estimate)', B.blank() && B.st().scope.length === 0, B.st().customer);
    ok('...and it is still stored for A', B.kept().length === 1 && B.kept()[0].id === aId, B.kept());

    // B keeps a draft of their own, then deletes it: A's stays.
    B.type(WALKIN); B.price();
    B.V2.close();
    B.answers.push('new');
    await open(B, {});
    ok('B keeps one of their own: two are stored, B sees only theirs', B.kept().length === 2 && B.V2.keptDrafts().length === 1 && B.V2.keptDrafts()[0].id !== aId, [B.kept().length, B.V2.keptDrafts()]);
    const bId = B.V2.keptDrafts()[0].id;
    // A delete answer that names A's id, from B's list (not reachable on screen, but it must not work).
    B.V2.close();
    B.answers.push('del:' + aId, 'delete', null);
    await B.V2.showKeptDrafts();
    ok('a Delete aimed at A\'s draft from B\'s session removes nothing of A\'s', B.kept().some((k) => k.id === aId && k.uid === 'u1'), B.kept());
    B.answers.push('del:' + bId, 'delete');
    await B.V2.showKeptDrafts();
    ok('B deleting their own leaves A\'s alone', B.kept().length === 1 && B.kept()[0].id === aId, B.kept());

    // A signs in again: A, B, A.
    lift.signIn(A.store, 'u1');
    const A2 = boot({ store: A.store }, { uid: 'u1' });
    ok('A signs in again and has the draft, with its label', A2.V2.keptDrafts().length === 1 && A2.V2.keptDrafts()[0].id === aId && A2.V2.keptDrafts()[0].label === 'Wendy Walkin', A2.V2.keptDrafts());
    await open(A2, { keptDraftId: aId });
    ok('...and it opens, with the customer and the work in it', A2.st().customer.name === 'Wendy Walkin' && A2.st().scope.length === 1, A2.st().customer);

    // An entry with no owner belongs to nobody.
    const Z = boot();
    Z.store[KEPT_KEY] = JSON.stringify([{ id: 'kz', uid: '', keptAt: Date.now(), label: 'Orphan', wasSaved: false, draft: { customer: { name: 'Orphan' } } }]);
    Z.W._user = {};
    ok('a draft stamped with no owner is listed to nobody (not even to a session with no person)', Z.V2.keptDrafts().length === 0, Z.V2.keptDrafts());
    const Z2 = boot();
    await open(Z2, {});
    Z2.type(WALKIN); Z2.price();
    Z2.W._user = {};
    Z2.V2.close();
    Z2.answers.push('new');
    await open(Z2, {});
    ok('with no signed-in person nothing is kept (it would belong to nobody): the old "could not be kept" message, nothing stored', Z2.toasts().some((t) => /could not be kept as a draft/.test(t)) && !Z2.kept().some((k) => !k.uid), [Z2.toasts().slice(-3), Z2.kept()]);
  });

  await section('18. Kept drafts: this user\'s only, capped, opened without the pin, deleted on request', async () => {
    const B = boot();
    ok('keptDrafts / showKeptDrafts are exposed', typeof B.V2.keptDrafts === 'function' && typeof B.V2.showKeptDrafts === 'function');
    await open(B, {});
    B.type(WALKIN); B.price();
    B.V2.close();
    B.answers.push('new');
    await open(B, {});
    const list = B.V2.keptDrafts();
    ok('one kept draft, labelled with the person', list.length === 1 && list[0].label === 'Wendy Walkin' && list[0].keptAt > 0, list);
    // Another user on this device does not see it.
    const other = boot({ store: B.store }, { uid: 'u2' });
    ok('another user sees none', other.V2.keptDrafts().length === 0);
    // The list: Open and Delete on each row; a note that it is this device only.
    B.V2.close();
    B.answers.push(null);
    await B.V2.showKeptDrafts();
    const dlg = B.asked[B.asked.length - 1];
    ok('the list is titled "Unsaved drafts" and says where drafts live, and for whom', dlg.title === 'Unsaved drafts' && String(dlg.note) === 'Drafts stay on this phone, for you only.', [dlg.title, dlg.note]);
    ok('each row offers Open and Delete', dlg.rows.length === 1 && dlg.rows[0].title === 'Wendy Walkin' && /^Kept /.test(dlg.rows[0].sub)
      && JSON.stringify(dlg.rows[0].acts.map((a) => a.label)) === JSON.stringify(['Open', 'Delete']), dlg.rows);
    // Open: loaded as a NEW estimate (no pin), removed from the list, and unsaved work from then on.
    B.answers.push('open:' + list[0].id);
    await B.V2.showKeptDrafts();
    await tick(15);
    ok('Open loads the draft', B.st().customer.name === 'Wendy Walkin' && B.st().scope.length === 1, B.st().customer);
    ok('…with no saved-estimate pin', B.W._v2SavedEstimateId == null && B.W._editingEstimateId == null);
    ok('…and it leaves the list', B.V2.keptDrafts().length === 0);
    ok('…the rep is told to save it', B.toasts().some((t) => /Draft opened\. Save it to keep it\./.test(t)), B.toasts().slice(-3));
    await tick(450);
    ok('…it autosaves like any unsaved work', B.unsavedInSlot());
    const id = await B.V2.save();
    ok('…and saving it creates an estimate', !!id && B.saves().length === 1 && B.saves()[0].kind === 'create', B.saves());
    // A draft kept from a SAVED estimate also saves as new (D3).
    B.st().measurements.rawSqft = 3333;
    B.V2.close();
    B.answers.push('new');
    await open(B, {});
    const k2 = B.V2.keptDrafts();
    ok('a draft kept from a saved estimate is marked so', k2.length === 1 && k2[0].wasSaved === true, k2);
    B.answers.push(null);
    await B.V2.showKeptDrafts();
    ok('…its row says it saves as a new estimate', /Saves as a new estimate\./.test(B.asked[B.asked.length - 1].rows[0].sub), B.asked[B.asked.length - 1].rows[0].sub);
    await open(B, { keptDraftId: k2[0].id });
    const id2 = await B.V2.save();
    ok('…opened and saved: a NEW estimate, the saved one untouched', id2 !== id && B.saves()[B.saves().length - 1].kind === 'create' && Number(B.fs['estimates/' + id].raw) === 2000, [id, id2, B.fs['estimates/' + id].raw]);
    // Delete asks once.
    B.st().measurements.rawSqft = 4444;
    B.V2.close();
    B.answers.push('new');
    await open(B, {});
    const k3 = B.V2.keptDrafts();
    B.answers.push('del:' + k3[0].id, 'keep', null);
    await B.V2.showKeptDrafts();
    ok('Delete asks first; "Keep" keeps it', B.V2.keptDrafts().length === 1 && B.asked.some((a) => /Delete this draft\? It cannot be brought back\./.test(String(a.body))), B.V2.keptDrafts().length);
    B.answers.push('del:' + k3[0].id, 'delete', null);
    await B.V2.showKeptDrafts();
    ok('Delete, confirmed, removes it', B.V2.keptDrafts().length === 0);
    // Cap: with 20 kept, "Start new" keeps the work open and says why.
    const C = boot();
    C.store[KEPT_KEY] = JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ id: 'k' + i, uid: 'u1', keptAt: 1000 + i, label: 'Draft ' + i, wasSaved: false, draft: { customer: { name: 'Draft ' + i }, scope: [] } })));
    await open(C, {});
    C.type(WALKIN); C.price();
    C.V2.close();
    C.answers.push('new');
    await open(C, { leadId: 'L2' });
    ok('at the cap: nothing is reset, the work is still open', C.st().customer.name === 'Wendy Walkin' && C.st().scope.length === 1 && !C.st().customer.leadId, C.st().customer);
    ok('…the list still holds 20', C.V2.keptDrafts().length === 20);
    ok('…and the rep is told to delete one', C.toasts().some((t) => /You have 20 drafts on this device\. Delete one under New Estimate, Unsaved drafts, then try again\./.test(t)), C.toasts().slice(-2));
    // Storage refuses the write: same, with its own sentence.
    const F = boot();
    await open(F, {});
    F.type(WALKIN); F.price();
    F.V2.close();
    const realSet = F.env.sandbox.localStorage.setItem;
    F.env.sandbox.localStorage.setItem = (k, v) => { if (k === KEPT_KEY) throw new Error('QuotaExceededError'); return realSet(k, v); };
    F.answers.push('new');
    await open(F, {});
    ok('storage full: the work is still open and the rep is told', F.st().customer.name === 'Wendy Walkin' && F.toasts().some((t) => /could not be kept as a draft on this device, so it is still open\. Save it first\./.test(t)), F.toasts().slice(-2));
    // Reopening another estimate with unsaved work keeps that work first.
    const seed = boot();
    await open(seed, { leadId: 'L1' });
    seed.price();
    const sid = await seed.V2.save();
    const R = boot(seed.carry());
    await open(R, {});
    R.type(WALKIN); R.price();
    R.V2.close();
    await open(R, { estimateId: sid });
    ok('reopen with unsaved work: the work is kept as a draft, with a message', R.kept().length === 1 && R.kept()[0].draft.customer.name === 'Wendy Walkin'
      && R.toasts().some((t) => /Your unsaved estimate was kept as a draft\. Find it under New Estimate, Unsaved drafts\./.test(t)), [R.kept().length, R.toasts().slice(-3)]);
    ok('…and the saved estimate is open', R.W._v2SavedEstimateId === sid && R.st().customer.name === 'Devon Price');
    // The chooser shows the row only when there is something to show.
    const E = boot({ store: R.store });
    vm.runInContext(SRC['docs/pro/js/estimate-entry.js'], E.env.sandbox, { filename: 'estimate-entry.js' });
    const names = () => { E.W.startNewEstimate(); return E.el('est-new-chooser')._kids[0]._kids.map((k) => (k._kids[1] && k._kids[1]._kids[0] && k._kids[1]._kids[0].textContent) || k.textContent); };
    ok('the New Estimate chooser lists "Unsaved drafts (1)"', names().indexOf('Unsaved drafts (1)') !== -1, names());
    const none = boot();
    vm.runInContext(SRC['docs/pro/js/estimate-entry.js'], none.env.sandbox, { filename: 'estimate-entry.js' });
    none.W.startNewEstimate();
    ok('…and no such row when there are none', !none.el('est-new-chooser')._kids[0]._kids.some((k) => /Unsaved drafts/.test((k._kids[1] && k._kids[1]._kids[0] && k._kids[1]._kids[0].textContent) || '')));
  });

  await section('19. A clean estimate is not "unsaved" however often it repaints', async () => {
    const B = boot();
    await open(B, { leadId: 'L1' });
    B.V2.setSearch('a'); B.V2.setSearch(''); B.V2.setCategory('all');
    ok('opened for a customer, repainted: not dirty', B.T.isDirty() === false);
    B.V2.close();
    await open(B, { leadId: 'L1' });
    ok('…and New for the same customer asks nothing', B.asked.length === 0);
    B.price();
    ok('one added line: dirty', B.T.isDirty() === true);
    const id = await B.V2.save();
    B.V2.setSearch('a'); B.V2.setSearch('');
    ok('saved, repainted: not dirty', B.T.isDirty() === false);
    const R = boot(B.carry());
    await open(R, { estimateId: id });
    R.V2.setSearch('a'); R.V2.setSearch('');
    ok('reopened, repainted: not dirty', R.T.isDirty() === false);
    R.V2.updateMeasurement('rawSqft', 2100);
    ok('reopened, one edit: dirty', R.T.isDirty() === true);
  });

  await section('20. A call brief: closed untouched leaves no unsaved work; "Continue it" still takes the same customer\'s brief', async () => {
    const BRIEF = {
      v: 1, transcriptOk: { reliable: true, cutOff: false, why: '' },
      summary: { text: 'Leak by the chimney.', quotes: ['leaking by the chimney'], inferred: false },
      fields: { insCarrier: null, claimNumber: null, dateOfLoss: null, adjusterName: null, adjusterMeetingYmd: null,
        damageType: { value: 'leak', quote: 'leaking by the chimney', conf: 'said' },
        jobType: { value: 'cash', quote: 'I will just pay for it myself', conf: 'said' },
        workKind: { value: 'repair', quote: 'I just want it fixed', conf: 'said' } },
      scope: { service: { value: 'Chimney flashing repair', quote: 'the flashing around the chimney' }, tierInterest: { value: 'best', quote: 'the best one you have' },
        stories: { value: 2, quote: 'it is a two story house' }, layers: { value: 2, quote: 'two layers on there' },
        mentions: { gutters: false, chimney: true, skylight: false, decking: false }, mentionQuotes: { chimney: 'the flashing around the chimney', skylight: '' }, saidQuantities: [] },
      promises: [], followUp: null, objections: [], competitor: null, people: [], stage: null,
      drafts: { estimate: true, proposal: false, followUp: null }, flags: { injection: false, unreliable: false, cutOff: false },
    };
    const brief = () => JSON.parse(JSON.stringify(BRIEF));
    const B = boot(null, { callLib: true });
    await open(B, { leadId: 'L1', callPrefill: { callId: 'cube_A1', brief: brief() } });
    await tick(30);
    ok('(the call\'s choices applied)', B.st().jobMode === 'cash' && B.st().workKind === 'repair' && B.st().measurements.stories === 2, [B.st().jobMode, B.st().workKind]);
    B.V2.close();
    ok('closed untouched: not unsaved work', B.T.isDirty() === false);
    await open(B, {});
    ok('…so the next New Estimate asks nothing and is blank', B.asked.length === 0 && B.blank(), [B.asked.length, B.st().customer]);
    // Unsaved work for a customer, then "Start estimate" on that customer's call brief.
    B.V2.close();
    await open(B, { leadId: 'L1' });
    B.price();
    const scope = JSON.stringify(B.st().scope);
    B.V2.close();
    B.answers.push('continue');
    await open(B, { leadId: 'L1', callPrefill: { callId: 'cube_A2', brief: brief() } });
    await tick(30);
    ok('asked first', B.asked.length === 1 && /Devon Price/.test(String(B.asked[0].body)), B.asked.length);
    ok('"Continue it": the rep\'s lines are intact and the call\'s choices are on, each marked from the call',
      JSON.stringify(B.st().scope) === scope && B.st().workKind === 'repair' && B.T.callPrefill.applied().length > 0, [B.st().workKind, B.T.callPrefill.applied().length]);
    B.V2.close();
    ok('closed untouched: the call\'s choices are undone, the rep\'s work is still unsaved work', B.st().workKind == null && JSON.stringify(B.st().scope) === scope && B.T.isDirty() === true, [B.st().workKind, B.T.isDirty()]);
    // A brief for ANOTHER customer never lands on this one's estimate: that is kept as a draft.
    await open(B, { leadId: 'L2', callPrefill: { callId: 'cube_A3', brief: brief() } });
    await tick(30);
    const k = B.kept() || [];
    ok('a brief for another customer starts their own estimate', B.st().customer.leadId === 'L2' && B.st().scope.length === 0 && B.st().workKind === 'repair', [B.st().customer.leadId, B.st().workKind]);
    ok('...and does not touch the first customer\'s, kept as a draft', k.length === 1 && k[0].draft.customer.leadId === 'L1' && JSON.stringify(k[0].draft.scope) === scope && k[0].draft.workKind == null, k.map((x) => [x.draft.customer.leadId, x.draft.workKind]));
  });

  await section('21. No dialog to ask with (the module did not load): nothing asked, nothing lost', async () => {
    const B = boot(null, { noDialog: true });
    ok('(no dialog module in this page)', !B.W.NBDEstimateCustomerLink);
    await open(B, { leadId: 'L1' });
    B.price();
    B.V2.close();
    B.W.openEstimateV2Builder({ leadId: 'L1' });
    ok('same customer: the unsaved work stays open, at once', B.st().scope.length === 1 && B.st().customer.leadId === 'L1' && (B.kept() || []).length === 0, B.st().scope.length);
    B.V2.close();
    B.W.openEstimateV2Builder({ leadId: 'L2' });
    ok('another customer: a new estimate for them, at once', B.st().customer.leadId === 'L2' && B.st().customer.name === 'Glen Hartley' && B.st().scope.length === 0, B.st().customer);
    ok('…and the unsaved work is kept as a draft, with the message', B.kept().length === 1 && B.kept()[0].draft.customer.leadId === 'L1' && B.kept()[0].draft.scope.length === 1
      && B.toasts().some((t) => /Kept as a draft\. Find it under New Estimate, Unsaved drafts\./.test(t)), [B.kept().length, B.toasts().slice(-2)]);
    B.W._cardDetailLeadId = 'L9';
    B.el('mJobDetail').classList.add('open');
    B.V2.close();
    B.W.openEstimateV2Builder({});
    ok('with no module the last-viewed customer is never guessed', !B.st().customer.leadId || B.st().customer.leadId === 'L2', B.st().customer);
  });

  await section('P. The dialog (estimate-customer-link.js ask) and its small helpers', async () => {
    const L = (() => { try { return require(path.join(ROOT, LINK_FILE)); } catch (_) { return null; } })();
    ok('the module loads in Node and exports ask / openCardLeadId / unsavedLabel', !!(L && typeof L.ask === 'function' && typeof L.openCardLeadId === 'function' && typeof L.unsavedLabel === 'function'));
    if (!L) return;
    ok('unsavedLabel: the name, else the address, else nothing', L.unsavedLabel({ customer: { name: ' Pat Lee ', address: '1 A St' } }) === 'Pat Lee'
      && L.unsavedLabel({ customer: { name: '', address: ' 1 A St ' } }) === '1 A St' && L.unsavedLabel({ customer: {} }) === '' && L.unsavedLabel(null) === '');
    // A DOM tree small enough to read, real enough to click.
    function tree() {
      const mk = (tag) => {
        const n = { tagName: tag.toUpperCase(), children: [], attrs: {}, className: '', _text: '', listeners: {}, parentNode: null, hidden: false, value: '',
          appendChild(c) { c.parentNode = n; n.children.push(c); return c; },
          removeChild(c) { n.children = n.children.filter((x) => x !== c); c.parentNode = null; return c; },
          remove() { if (n.parentNode) n.parentNode.removeChild(n); },
          setAttribute(k, v) { n.attrs[k] = String(v); }, getAttribute(k) { return Object.prototype.hasOwnProperty.call(n.attrs, k) ? n.attrs[k] : null; },
          addEventListener(t, fn) { (n.listeners[t] = n.listeners[t] || []).push(fn); },
          removeEventListener(t, fn) { n.listeners[t] = (n.listeners[t] || []).filter((f) => f !== fn); },
          focus() { doc.activeElement = n; }, contains(x) { for (let p = x; p; p = p.parentNode) if (p === n) return true; return false; },
        };
        Object.defineProperty(n, 'textContent', { get() { return n._text + n.children.map((c) => c.textContent).join(''); }, set(v) { n._text = String(v); n.children = []; } });
        Object.defineProperty(n, 'innerHTML', { set() { throw new Error('innerHTML is not used by the dialog'); }, get() { return ''; } });
        return n;
      };
      const doc = { createElement: mk, body: mk('body'), activeElement: null, listeners: {},
        addEventListener(t, fn) { (doc.listeners[t] = doc.listeners[t] || []).push(fn); },
        removeEventListener(t, fn) { doc.listeners[t] = (doc.listeners[t] || []).filter((f) => f !== fn); } };
      return doc;
    }
    const all = (n, out) => { out = out || []; out.push(n); n.children.forEach((c) => all(c, out)); return out; };
    const fire = (n, type, ev) => (n.listeners[type] || []).slice().forEach((fn) => fn(Object.assign({ type, target: n, preventDefault() {}, stopPropagation() {} }, ev || {})));
    const sb = { window: {}, document: tree(), setTimeout, clearTimeout, Promise };
    sb.window.window = sb.window; sb.window.document = sb.document;
    vm.createContext(sb);
    vm.runInContext(read(LINK_FILE), sb, { filename: 'estimate-customer-link.js' });
    const A = sb.window.NBDEstimateCustomerLink;
    const opener = sb.document.createElement('button');
    sb.document.body.appendChild(opener); opener.focus();
    const evil = '<img src=x onerror=alert(1)>';
    let p = A.ask({ title: 'Unsaved estimate', body: 'You have an unsaved estimate for ' + evil + '. Continue it, or start new?', note: 'Start new keeps this one as a draft on this device.',
      buttons: [{ id: 'continue', label: 'Continue it', primary: true }, { id: 'new', label: 'Start new' }], escId: 'continue' });
    let back = sb.document.body.children[sb.document.body.children.length - 1];
    ok('it is a modal dialog above the builder', back.getAttribute('role') === 'dialog' && back.getAttribute('aria-modal') === 'true' && /\becl-back\b/.test(back.className) && /\bdlg-back\b/.test(back.className), [back.attrs, back.className]);
    ok('the title, the body and the note are on it as text', /Unsaved estimate/.test(back.textContent) && back.textContent.indexOf(evil) !== -1 && /keeps this one as a draft/.test(back.textContent));
    ok('typed text never becomes markup (no element was made from it)', !all(back).some((n) => n.tagName === 'IMG'));
    // D3 (review 2026-12-14): a screen reader reads the title and then what is described, before the buttons. The card's essential
    // warning (what an Unassign would clear) is its body paragraph, so the dialog points at it.
    const idOf = (n) => n.getAttribute('id');
    const inside = (root, id) => all(root).find((x) => idOf(x) === id) || null;
    const described = String(back.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    ok('D3: the dialog has aria-describedby, and each id in it is an element inside this dialog', described.length >= 1 && described.every((id) => !!inside(back, id)), [back.attrs, described]);
    ok('D3: what it describes is the body paragraph, typed text and all, not the title or a button', described.length >= 1 && described.every((id) => { const n = inside(back, id); return !!n && n.tagName === 'P' && n.className === 'ecl-body'; })
      && described.map((id) => inside(back, id).textContent).join(' ').indexOf('You have an unsaved estimate for') !== -1, described.map((id) => inside(back, id) && inside(back, id).textContent));
    ok('D3: the title is still the dialog\'s label', !!inside(back, back.getAttribute('aria-labelledby')) && inside(back, back.getAttribute('aria-labelledby')).tagName === 'H3', back.attrs);
    const btns = all(back).filter((n) => n.tagName === 'BUTTON');
    ok('two buttons, in the order given', btns.map((b) => b.textContent).join('|') === 'Continue it|Start new', btns.map((b) => b.textContent));
    // F4 (final fixes, flipped on purpose): this pinned "focus moves to the first button". The first button is at the foot of a long
    // list (off screen, and Enter pressed it unseen), so the focus now starts on the card itself; Tab goes in to the first control
    // (that part is checked in tests/estimate-customer-link-flow-2026-12-10.test.js, section P, where the page can list its controls).
    ok('F4: focus moves to the card itself (a dialog, tabindex -1), not to the first button', sb.document.activeElement === back && sb.document.activeElement !== btns[0] && back.getAttribute('tabindex') === '-1', [sb.document.activeElement && sb.document.activeElement.tagName]);
    fire(btns[1], 'click');
    ok('a tap resolves that button\'s id', (await p) === 'new');
    ok('the dialog is gone and focus is back on the opener', sb.document.body.children.indexOf(back) === -1 && sb.document.activeElement === opener);
    // Esc and the backdrop resolve escId.
    p = A.ask({ title: 'T', body: 'B', buttons: [{ id: 'a', label: 'A' }], escId: 'continue' });
    back = sb.document.body.children[sb.document.body.children.length - 1];
    let stopped = false;
    (sb.document.listeners.keydown || []).slice().forEach((fn) => fn({ key: 'Escape', preventDefault() {}, stopPropagation() { stopped = true; } }));
    ok('Esc resolves escId and does not reach the screen underneath', (await p) === 'continue' && stopped);
    p = A.ask({ title: 'T', body: 'B', buttons: [{ id: 'a', label: 'A' }] });
    back = sb.document.body.children[sb.document.body.children.length - 1];
    fire(back, 'click', { target: back });
    ok('a tap on the backdrop resolves null when no escId is given', (await p) === null);
    // D3: the ids are unique per open card (two can be open at once), cover every body line, and a card with no body points at nothing.
    const esc = () => (sb.document.listeners.keydown || []).slice().forEach((fn) => fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
    const pOne = A.ask({ title: 'One', body: ['First line', 'Second line'], buttons: [{ id: 'a', label: 'A' }], escId: 'a' });
    const backOne = sb.document.body.children[sb.document.body.children.length - 1];
    const pTwo = A.ask({ title: 'Two', body: 'Other card', buttons: [{ id: 'b', label: 'B' }], escId: 'b' });
    const backTwo = sb.document.body.children[sb.document.body.children.length - 1];
    const idsOne = String(backOne.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    const idsTwo = String(backTwo.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    ok('D3: two lines of body: both are described', idsOne.length === 2 && idsOne.map((id) => inside(backOne, id) && inside(backOne, id).textContent).join('|') === 'First line|Second line', idsOne);
    ok('D3: two cards open together get different ids, and each id is found only in its own card', idsTwo.length === 1 && idsOne.concat(idsTwo).every((id, i, a) => a.indexOf(id) === i)
      && idsTwo.every((id) => !!inside(backTwo, id) && !inside(backOne, id)), [idsOne, idsTwo]);
    esc(); esc();
    await pTwo; await pOne;
    const pNone = A.ask({ title: 'No body', buttons: [{ id: 'a', label: 'A' }], escId: 'a' });
    const backNone = sb.document.body.children[sb.document.body.children.length - 1];
    ok('D3: a card with no body has no aria-describedby (never a pointer at nothing)', backNone.getAttribute('aria-describedby') === null, backNone.attrs);
    esc();
    await pNone;
    // Rows: a plain row resolves its id; a row with its own buttons resolves theirs.
    p = A.ask({ title: 'Unsaved drafts', rows: [{ id: 'r1', title: 'Row one', sub: 'under it', tag: 'Tag' }, { id: 'r2', title: 'Row two', acts: [{ id: 'open:r2', label: 'Open' }, { id: 'del:r2', label: 'Delete' }] }], buttons: [{ id: 'x', label: 'Cancel' }] });
    back = sb.document.body.children[sb.document.body.children.length - 1];
    const rowBtns = all(back).filter((n) => n.tagName === 'BUTTON');
    ok('rows are drawn with their text', /Row one/.test(back.textContent) && /under it/.test(back.textContent) && /Row two/.test(back.textContent));
    fire(rowBtns.find((b) => b.textContent === 'Delete'), 'click');
    ok('a row\'s own button resolves its id', (await p) === 'del:r2');
    p = A.ask({ title: 'Pick', rows: [{ id: 'r1', title: 'Row one' }], buttons: [{ id: 'x', label: 'Cancel' }] });
    back = sb.document.body.children[sb.document.body.children.length - 1];
    fire(all(back).filter((n) => n.tagName === 'BUTTON').find((b) => /Row one/.test(b.textContent)), 'click');
    ok('a plain row resolves its id', (await p) === 'r1');
    // openCardLeadId: only while a card is really open.
    const page = (open, hidden) => ({ getElementById: (id) => (id === 'mJobDetail' ? { classList: { contains: (c) => c === 'open' && open }, hidden: hidden } : null) });
    const withWin = (doc, lead) => { const s = { window: { _cardDetailLeadId: lead }, document: doc, setTimeout, clearTimeout, Promise }; s.window.window = s.window; s.window.document = doc; vm.createContext(s); vm.runInContext(read(LINK_FILE), s); return s.window.NBDEstimateCustomerLink.openCardLeadId(); };
    ok('openCardLeadId: card open → the id', withWin(page(true, false), 'L9') === 'L9');
    ok('openCardLeadId: card closed → null', withWin(page(false, true), 'L9') === null);
    ok('openCardLeadId: "open" class but hidden → null', withWin(page(true, true), 'L9') === null);
    ok('openCardLeadId: no id remembered → null', withWin(page(true, false), '') === null);
  });

  await section('Q. Wiring (source pins: 2)', async () => {
    const hiddenCopy = kit.cssRule(kit.read('docs/pro/css/estimate-send.css'), '.btn.btn-ghost.v2-save-copy[hidden]');
    // D3: the Unassign title is the first dialog title built from customer data ('Unassign ' + a first name + '?'); a long unbroken word in
    // it must wrap inside the card (the body paragraph already does). Measured in a browser at 320x568: repro/estmerge/replay5.
    const dlgTitle = kit.cssRule(kit.read('docs/pro/css/estimate-send.css'), '.ecl-dlg .dlg-h');
    ok('D3: the dialog title may break a long unbroken word (overflow-wrap: anywhere), like the body', !!dlgTitle && dlgTitle['overflow-wrap'] === 'anywhere', dlgTitle);
    ok('the hidden "Save as copy" button is really hidden (V-09)', !!hiddenCopy && hiddenCopy.display === 'none');
    const loader = read('docs/pro/js/script-loader.js');
    ok('the estimates bundle loads estimate-customer-link.js before estimates.js', /'js\/estimate-customer-link\.js\?v=\d+',[\s\S]*?'js\/estimates\.js\?v=\d+'/.test(loader.slice(loader.indexOf('estimates: ['))));
    const wiz = read('docs/pro/js/estimate-v3-wizard.js');
    ok('"Draw it" marks the trip before it leaves the builder', /function drawIt\(\)[\s\S]{0,900}EstimateV2UI\.markDrawTrip\(\)[\s\S]{0,400}goTo\('draw'\)/.test(wiz));
    // The Draw tool's hand-off, run for real: the address typed there rides
    // along, and no customer does (SP-01, SP-03).
    const sendFn = kit.sliceFn(kit.read('docs/pro/js/maps-routing.js'), '_sendToV2', { unique: true });
    const sent = [];
    const drawPage = {
      window: { openEstimateV2Builder: (o) => sent.push(o), _cardDetailLeadId: 'L9' },
      document: { getElementById: (id) => (id === 'drawSearch' ? { value: '  9 Draw Ct, Dayton, OH 45402 ' } : null) },
      _rememberImportCounts: () => {},
    };
    vm.createContext(drawPage);
    vm.runInContext(String(sendFn) + '\n_sendToV2({ v2: { rawSqft: 2400 }, sentCounts: {} });', drawPage);
    ok('the Draw tool opens the builder once', sent.length === 1, sent.length);
    ok('… with its measurements', !!sent[0] && !!sent[0].importMeasurements && sent[0].importMeasurements.rawSqft === 2400);
    ok('… with the address typed in the Draw tool', !!sent[0] && sent[0].address === '9 Draw Ct, Dayton, OH 45402', sent[0] && sent[0].address);
    ok('… marked as the Draw tool\'s own way back (D1), so the builder honours a waiting trip for it and for no other import', !!sent[0] && sent[0].fromDraw === true, sent[0]);
    ok('… and never a customer', !!sent[0] && !('leadId' in sent[0]) && !('estimateId' in sent[0]), sent[0] && Object.keys(sent[0]).join());
  });

  console.log('\n══════════════════════════════════════════════════');
  console.log('ESTIMATE NEW-IS-NEW: ' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('Failures:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
}

main().catch((e) => { console.error(e); process.exit(1); });
