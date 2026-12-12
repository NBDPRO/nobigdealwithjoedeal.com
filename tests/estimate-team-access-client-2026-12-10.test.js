#!/usr/bin/env node
/*
 * estimate-team-access-client-2026-12-10.test.js — what the browser writes when
 * the signed-in user is NOT the estimate's creator.
 *
 * Owner's decision (2026-12-10, "Owner and managers can"): a company_admin or
 * manager edits, assigns, archives and sends ANY estimate of their company.
 * firestore.rules admits that writer only if the write leaves the ownership
 * fields alone (userId, companyId, createdBy, createdAt and the view / signed
 * price stamps are frozen for everyone). So the question for the client is
 * narrow: does a save by a manager or company_admin on a rep's estimate ever
 * carry one of those keys, or take the create path that stamps the manager as
 * the owner? The rules suite (firestore-rules.estimate-team-access-2026-12-10)
 * proves the rule side; this proves the client side, on the real code:
 *
 *   A. estimate-v2-ui.js on the real engine stack: a rep's saved estimate,
 *      carrying every frozen field, is reopened by a manager; the payload the
 *      builder produces carries none of them (and no id).
 *   B. window._saveEstimate (dashboard-bootstrap.module.js, the real function,
 *      cut out and run against a recording Firestore) with that payload: ONE
 *      update of that estimate, keys = the payload + updatedAt, no create.
 *   C. The contrast that makes B meaningful: a save with no edit id is a NEW
 *      estimate that belongs to whoever saved it, in their own company.
 *   D. window._duplicateEstimate (the Duplicate button) by a manager: the copy
 *      is the manager's own, in the source's company, and carries no
 *      signature or signed-price state.
 *   E. A rep's own save is unchanged (the same payload shape, no extra keys).
 *
 * No client file changed for this decision: the one place that would have
 * broken (the update branch of _saveEstimate) writes only the builder payload.
 * Run: node tests/estimate-team-access-client-2026-12-10.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '  — ' + detail : '')); }
}
function section(name) { console.log('\n' + name); }

// What firestore.rules freezes on an estimate for every writer (the rules suite
// pins the rule itself; this is the client's side of the same list).
const FROZEN = ['userId', 'companyId', 'createdBy', 'createdAt', 'viewedAt', 'viewCount', 'lastViewedAt', 'lastViewedVia', 'signedPrice'];

function braceBlock(src, from) {
  const open = src.indexOf('{', from);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(open, i + 1); }
  }
  return null;
}

// Same fake window/document/localStorage as estimate-reopen-min-job-2026-11-14.
function makeSandbox() {
  const byId = {};
  function el(tag) {
    const classes = new Set();
    return {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '',
      style: {}, dataset: {}, disabled: false, firstChild: null, checked: false,
      classList: {
        add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); },
        toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      focus() {}, setSelectionRange() {}, remove() {},
    };
  }
  const document = {
    head: el('head'), body: el('body'), createElement: el,
    getElementById(id) { return byId[id] || null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
  };
  const store = {};
  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; },
  };
  const win = { localStorage, document };
  win.window = win;
  const sandbox = {
    window: win, document, localStorage, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise,
    CSS: { escape: (s) => String(s) }, location: { origin: 'https://example.test' },
  };
  vm.createContext(sandbox);
  return { win, sandbox };
}
const FILES = [
  'docs/pro/js/estimate-config.js', 'docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js',
  'docs/pro/js/estimate-builder-v2.js', 'docs/pro/js/estimate-logic-engine.js', 'docs/pro/js/estimate-finalization.js',
  'docs/pro/js/upgrade-pricing.js', 'docs/pro/js/care-plan-discount.js', 'docs/pro/js/estimate-v2-ui.js',
];
function catalog(labor) {
  const item = { code: 'JT TEST-0', name: 'Synthetic repair line', category: 'custom', unit: 'EA', materialCost: 0, laborCost: labor, qtyFormula: '1', tier: 'any' };
  return { byCode: { 'JT TEST-0': item }, find: (c) => (c === 'JT TEST-0' ? item : null), items: [item] };
}
function boot() {
  const env = makeSandbox();
  FILES.forEach((f) => vm.runInContext(read(f), env.sandbox, { filename: path.basename(f) }));
  env.win.NBD_XACT_CATALOG = catalog(212);
  return { W: env.win, T: env.win.EstimateV2UI && env.win.EstimateV2UI._test };
}

// The estimate as a REP saved it (the builder's own payload), then stored with
// everything the server and the create branch add on top.
function repsSavedEstimate(T) {
  const st = T.getState();
  st._reopenedClean = false; st._reopenedDoc = null;
  st.mode = 'line-item'; st.jobMode = 'cash'; st.tier = 'better'; st.county = '';
  st.measurements = Object.assign({}, st.measurements, { rawSqft: 100, pitch: 6 });
  st.scope = [{ code: 'JT TEST-0', overrides: {} }];
  st.passThru = []; st.upgrades = []; st.photos = [];
  st.minJobCharge = 500;
  st.customer = { name: 'Pat Homeowner', address: '1 Test St, Milford, OH 45150', phone: '', email: 'pat@example.test', leadId: 'LEAD1' };
  const payload = T.buildSavePayload(T.effectiveEstimate(), st);
  return JSON.parse(JSON.stringify(Object.assign({
    id: 'EST1', leadId: 'LEAD1',
    userId: 'alice', companyId: 'co-a', createdBy: 'alice', createdAt: { seconds: 1760000000 },
    viewedAt: { seconds: 1760100000 }, viewCount: 3, lastViewedAt: { seconds: 1760100000 }, lastViewedVia: 'link',
    signedPrice: { cents: 90000 },
  }, payload)));
}

// The real window._saveEstimate / window._duplicateEstimate, cut out of
// dashboard-bootstrap.module.js and run against a recording Firestore.
const BOOT = read('docs/pro/js/dashboard-bootstrap.module.js');
function cutFn(anchor) {
  const at = BOOT.indexOf(anchor);
  return at === -1 ? null : { at, body: braceBlock(BOOT, at + anchor.length) };
}
function runner(user, claims, estimates) {
  const writes = []; const adds = []; const store = { 'leads/LEAD1': { userId: 'alice', companyId: 'co-a', primaryEstimateId: 'EST1', jobValue: 1 } };
  const win = { _user: user, _userClaims: claims, _estimates: estimates, _editingEstimateId: null };
  const api = {
    window: win, db: {},
    doc: (_db, col, id) => ({ path: col + '/' + id }),
    collection: (_db, col) => ({ col }),
    serverTimestamp: () => 'TS',
    getDoc: async (ref) => ({ exists: () => !!store[ref.path], data: () => store[ref.path] }),
    updateDoc: async (ref, patch) => { writes.push({ path: ref.path, patch }); },
    addDoc: async (ref, data) => { adds.push({ col: ref.col, data }); return { id: 'NEW1' }; },
    loadEstimates: async () => {},
    _estValue: (e) => Number(e && e.grandTotal) || 0,
    _canStampJobValue: (v) => Number.isFinite(v) && v > 0,
    normalizeStage: (s) => s, S: { NEW: 'new' }, _estimateBumpToContacted: async () => {},
    console: { warn() {}, error() {}, log() {} },
  };
  const names = Object.keys(api);
  const save = cutFn('window._saveEstimate = async (data) =>');
  const dup = cutFn('window._duplicateEstimate = async (id) =>');
  const h = save && BOOT.lastIndexOf('const _LEAD_STAMP_WARN', save.at);
  const helpers = (h !== -1 && h != null && save.at - h < 2000) ? BOOT.slice(h, save.at) : '';
  const saveFn = save && new Function(...names, helpers + '\nreturn async (data) => ' + save.body + ';')(...names.map((k) => api[k]));
  const dupFn = dup && new Function(...names, 'return async (id) => ' + dup.body + ';')(...names.map((k) => api[k]));
  return { saveFn, dupFn, win, writes, adds };
}

(async () => {
  console.log('\nESTIMATE TEAM ACCESS (client) — a save by someone who is not the creator\n');

  section('A. A manager reopens a rep\'s estimate: the payload the builder writes');
  const { W, T } = boot();
  ok('estimate-v2-ui.js loaded on the real engine stack with its _test surface', !!(T && T.rehydrateFromSaved && T.buildSavePayload));
  const saved = repsSavedEstimate(T);
  ok('setup: the stored estimate carries every frozen field, as the server and the create branch leave it', FROZEN.every((k) => k in saved), Object.keys(saved).join(','));
  W._user = { uid: 'eve' }; W._userClaims = { role: 'manager', companyId: 'co-a' };
  W._estimates = [saved];
  T.rehydrateFromSaved('EST1');
  const st2 = T.getState();
  const payload = T.buildSavePayload(T.effectiveEstimate(), st2);
  const leaked = FROZEN.filter((k) => k in payload);
  ok('the payload carries none of the frozen ownership / view / signed-price keys', leaked.length === 0, leaked.join(','));
  ok('... nor the document id', !('id' in payload));
  ok('... and it is a real payload (a total and rows)', Number(payload.grandTotal) > 0 && Array.isArray(payload.rows) && payload.rows.length > 0, Object.keys(payload).slice(0, 12).join(','));
  const asJson = JSON.parse(JSON.stringify(payload));
  ok('... the same after a JSON round trip (nothing hides in a getter or prototype)', FROZEN.every((k) => !(k in asJson)));

  section('B. The real _saveEstimate, edit branch: one update of the rep\'s estimate, nothing re-stamped');
  {
    const r = runner({ uid: 'eve' }, { role: 'manager', companyId: 'co-a' }, [saved]);
    ok('anchor: window._saveEstimate and _duplicateEstimate are found in dashboard-bootstrap.module.js', !!(r.saveFn && r.dupFn));
    r.win._editingEstimateId = 'EST1';
    const ret = await r.saveFn(payload);
    const est = r.writes.filter((w) => w.path === 'estimates/EST1');
    ok('it returns the edited estimate\'s id', ret === 'EST1', String(ret));
    ok('exactly one write to that estimate, and no new estimate', est.length === 1 && r.adds.length === 0, JSON.stringify(r.writes.map((w) => w.path)) + ' adds=' + r.adds.length);
    const keys = est.length ? Object.keys(est[0].patch) : [];
    ok('the written keys are the builder payload plus updatedAt, nothing else', keys.filter((k) => k !== 'updatedAt').every((k) => k in payload) && keys.includes('updatedAt') && keys.length === Object.keys(payload).length + (('updatedAt' in payload) ? 0 : 1), keys.join(','));
    ok('no frozen key is among them (the rule would refuse the write)', FROZEN.every((k) => !keys.includes(k)), keys.filter((k) => FROZEN.includes(k)).join(','));
    ok('the edit id is cleared, the manager\'s own uid is written nowhere on the estimate', r.win._editingEstimateId === null && JSON.stringify(est[0] ? est[0].patch : {}).indexOf('"eve"') === -1);
    // an assign (the same save path with a customer) and the same for a company_admin
    const r2 = runner({ uid: 'carol' }, { role: 'company_admin', companyId: 'co-a' }, [saved]);
    r2.win._editingEstimateId = 'EST1';
    await r2.saveFn(Object.assign({}, payload, { leadId: 'LEAD2' }));
    const e2 = r2.writes.find((w) => w.path === 'estimates/EST1');
    ok('a company_admin\'s re-assign writes leadId and no frozen key', !!e2 && e2.patch.leadId === 'LEAD2' && FROZEN.every((k) => !(k in e2.patch)));
  }

  section('C. The contrast: no edit id means a NEW estimate, owned by whoever saved it');
  {
    const r = runner({ uid: 'eve' }, { role: 'manager', companyId: 'co-a' }, []);
    const id = await r.saveFn(payload);
    const a = r.adds[0] && r.adds[0].data;
    ok('a new estimate is created (nothing is written onto the rep\'s)', id === 'NEW1' && r.adds.length === 1 && !r.writes.some((w) => w.path === 'estimates/EST1'));
    ok('it belongs to the manager, in the manager\'s company', !!a && a.userId === 'eve' && a.companyId === 'co-a');
    const solo = runner({ uid: 'solo1' }, {}, []);
    await solo.saveFn(payload);
    ok('a solo owner\'s new estimate is keyed by their own uid (unchanged)', !!solo.adds[0] && solo.adds[0].data.userId === 'solo1' && solo.adds[0].data.companyId === 'solo1');
  }

  section('D. Duplicate by a manager: the copy is theirs, in the source\'s company');
  {
    const src = Object.assign({}, saved, { signatureStatus: 'signed', signatureEnvelopeId: 'ENV1', signedAt: { seconds: 1 } });
    const r = runner({ uid: 'eve' }, { role: 'manager', companyId: 'co-a' }, [src]);
    const id = await r.dupFn('EST1');
    const c = r.adds[0] && r.adds[0].data;
    ok('a copy is created', id === 'NEW1' && !!c);
    ok('the copy\'s userId is the manager\'s and its companyId is the source\'s (the manager\'s own company, as the create rule requires)', !!c && c.userId === 'eve' && c.companyId === 'co-a');
    ok('the copy carries no signature state and no signed price', !!c && !('signedPrice' in c) && !('signatureStatus' in c) && !('signatureEnvelopeId' in c) && !('signedAt' in c));
    ok('the copy is unassigned and named as a copy', !!c && c.leadId === null && / \(copy\)$/.test(String(c.name || '')));
  }

  section('E. A rep\'s own save is unchanged');
  {
    const r = runner({ uid: 'alice' }, { role: 'sales_rep', companyId: 'co-a' }, [saved]);
    r.win._editingEstimateId = 'EST1';
    await r.saveFn(payload);
    const e = r.writes.find((w) => w.path === 'estimates/EST1');
    ok('the same single update with the same keys', !!e && FROZEN.every((k) => !(k in e.patch)) && r.adds.length === 0);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
