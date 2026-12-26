#!/usr/bin/env node
/**
 * tests/estimate-save-again-2026-11-14.test.js — "Save Again" on the V2
 * estimate builder UPDATES the estimate; "Save as copy" makes the duplicate.
 *
 * The bug: after the first save, the button read "✓ Saved — Save Again?",
 * but window._saveEstimate clears window._editingEstimateId after an update
 * and a fresh estimate never had one, so every later tap went down the
 * CREATE branch: a second estimate on the customer each time, and (because
 * the lead now had a primary estimate) "Use this new estimate's $X instead?"
 * Jo's decision (2026-11-14): Save Again updates the same estimate; a
 * separate "Save as copy" action makes a duplicate when one is wanted.
 *
 *   A. Fresh estimate: Save, Save again → one create, then an update of THAT
 *      estimate; the edit id never leaks past the save.
 *   B. "Save as copy" → a new estimate; Save after it updates the COPY.
 *   C. A reopened estimate: Save, Save again → both update it; Save as copy
 *      leaves it alone.
 *   D. Signed / out for signature since the save → Save again refuses with a
 *      message naming Save as copy, writes nothing; Save as copy still works.
 *   E. Changed on another device since the save → asks before overwriting;
 *      "no" writes nothing, "yes" updates.
 *   F. Gone from the list (archived elsewhere) → saved as a new estimate,
 *      never written onto the archived one, and the rep is told.
 *   G. Markup + wiring: a CSP-safe data-action button, hidden until there is
 *      a saved estimate, placed by the V3 wizard.
 *
 * Behaviour, not source shape (except G): estimate-v2-ui.js runs in a vm with
 * a fake _saveEstimate that mirrors the real one's create / update split.
 * Run: node tests/estimate-save-again-2026-11-14.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + String(detail).slice(0, 300) : '')); }
}
async function asection(title, fn) {
  console.log(title);
  try { await fn(); } catch (e) { ok(title + ' — ran', false, e && e.stack); }
}

function fakeEl(id) {
  const cls = new Set();
  return {
    id, textContent: '', innerHTML: '', hidden: false, disabled: false, style: {}, value: '',
    classList: {
      add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
      toggle: (c, on) => { const want = on === undefined ? !cls.has(c) : !!on; if (want) cls.add(c); else cls.delete(c); return want; },
    },
  };
}
function fakeDoc(ids) {
  const els = {};
  (ids || []).forEach((i) => { els[i] = fakeEl(i); });
  return {
    els,
    getElementById: (i) => els[i] || null,
    querySelector: () => null, querySelectorAll: () => [],
    createElement: () => Object.assign(fakeEl(''), { appendChild() {}, addEventListener() {}, setAttribute() {} }),
    addEventListener() {}, body: { appendChild() {} }, head: { appendChild() {} },
  };
}
const ts = (ms) => ({ toMillis: () => ms });

// estimate-v2-ui.js in a vm. _saveEstimate mirrors the real one
// (dashboard-bootstrap.module.js): an edit id → updateDoc that doc and clear
// the id; none → addDoc a NEW doc. Both keep window._estimates current, as
// the real one's loadEstimates() does.
function loadV2(opts) {
  opts = opts || {};
  const SRC = read('docs/pro/js/estimate-v2-ui.js');
  const doc = fakeDoc(['v2saveBtn', 'v2saveCopyBtn', 'v2saveStatus', 'v2signBtn', 'v2signStatus', 'v2kyNote',
    'v2kyContractBtn', 'v2sendHoBtn', 'v2shareStatus', 'v2shareBox', 'estV2Modal', 'v2coName', 'v2coEmail', 'v2cosign']);
  doc.els.v2saveCopyBtn.hidden = true; // as the markup ships it
  const calls = [];
  const win = {};
  win.window = win;
  win._user = { uid: 'u1' };
  win._leads = [];
  // `store` is Firestore (what a fresh getDoc reads); window._estimates is the
  // page's cached list, which can be stale or emptied (a failed loadEstimates).
  const store = {};
  (opts.estimates || []).forEach((e) => { store[e.id] = e; });
  win._estimates = (opts.estimates || []).slice();
  win.db = {};
  win.doc = (_db, col, id) => ({ col, id });
  win.getDoc = async (ref) => {
    calls.push(['read', ref.id]);
    if (opts.readFails) throw new Error('unavailable');
    const d = store[ref.id];
    return { exists: () => !!d, data: () => Object.assign({}, d) };
  };
  win.NBDJurisdiction = J;
  win._functions = {};
  win._httpsCallable = (_fns, name) => async () => {
    calls.push(['callable', name]);
    return { data: { ok: true, emailed: true, link: 'https://nobigdealwithjoedeal.com/pro/esign.html?t=ABCDEFGHJKMNPQRS' } };
  };
  win.CloseBoard = {
    createFromEstimate: () => { calls.push(['deal']); return { id: 'dr_1' }; },
    getAcceptLink: async () => 'https://example.test/deal/tok123',
    markShared: () => {},
  };
  win.open = () => null;
  win.NBD_XACT_CATALOG = { find: (code) => ({ code, name: code, unit: 'SQ' }) };
  win.EstimateLogic = {
    resolveEstimate: () => ({ lines: [{ code: 'RFG', name: 'Shingles', quantity: 20, unit: 'SQ', lineTotal: 9000 }], subtotal: 9000, tax: 0, total: 9000 }),
    buildContext: (x) => x, MEASUREMENT_VARS: [],
  };
  win.EstimateBuilderV2 = {
    loadSettings: () => ({ countyTax: {} }),
    calculatePerSq: () => ({}),
    calculateAllTiers: () => ({
      economy: { total: 9000, subtotal: 9000 }, good: { total: 11000, subtotal: 11000 },
      better: { total: 13000, subtotal: 13000 }, best: { total: 15000, subtotal: 15000 }, beyond: { total: 17000, subtotal: 17000 },
    }),
  };
  let n = 0, clock = 1000;
  win._saveEstimate = async (payload) => {
    const editId = win._editingEstimateId || null;
    if (opts.saveFails) { calls.push(['save', { editing: editId, failed: true }]); return null; }
    clock += 10;
    win._saveEstimateWarning = opts.leadWarn || null;
    await Promise.resolve(); // a real write yields (lets a double tap overlap)
    if (editId) {
      calls.push(['save', { editing: editId, kind: 'update' }]);
      if (store[editId]) Object.assign(store[editId], payload, { updatedAt: ts(clock) });
      win._editingEstimateId = null;
      return editId;
    }
    const id = 'est_new' + (++n);
    calls.push(['save', { editing: null, kind: 'create', id }]);
    store[id] = Object.assign({ id, userId: 'u1' }, payload, { createdAt: ts(clock), updatedAt: ts(clock) });
    win._estimates.push(store[id]);
    return id;
  };
  win.showToast = (m, t) => { calls.push(['toast', m, t]); };
  win.nbdConfirm = async (m) => { calls.push(['confirm', m]); return opts.confirm !== undefined ? opts.confirm : true; };
  win.location = { href: 'https://example.test/pro/dashboard' };
  const sandbox = {
    window: win, document: doc, navigator: {},
    console: { log() {}, warn() {}, error() {} },
    Date, Math, JSON, Set, Map, Promise, setTimeout: () => 0, clearTimeout() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  vm.runInNewContext(SRC, sandbox, { filename: 'estimate-v2-ui.js' });
  const UI = win.EstimateV2UI;
  const T = UI._test;
  const st = T.getState();
  st.scope = [{ code: 'RFG' }];
  st.measurements.rawSqft = 2000;
  st.mode = 'per-sq';
  st.jobMode = 'cash';
  st.tier = 'better';
  st.customer = { name: 'Pat Homeowner', address: '1 Test St, Milford, OH 45150', phone: '', email: 'pat@example.test', leadId: 'L1' };
  return { UI, T, st, win, doc, calls, store };
}
const J = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));
const saves = (V) => V.calls.filter((c) => c[0] === 'save').map((c) => c[1]);
const creates = (V) => saves(V).filter((s) => s.kind === 'create');
const findEst = (V, id) => V.store[id];
const toasts = (V) => V.calls.filter((c) => c[0] === 'toast').map((c) => c[1]);

async function main() {
  await asection('A. Fresh estimate: Save, then Save again updates the same estimate', async () => {
    const V = loadV2();
    const id1 = await V.UI.save();
    ok('first Save creates the estimate', id1 === 'est_new1' && creates(V).length === 1, JSON.stringify(saves(V)));
    V.st.measurements.rawSqft = 2400; // the rep changes something, then saves again
    const id2 = await V.UI.save();
    const s = saves(V);
    ok('second Save is an UPDATE of that estimate', s.length === 2 && s[1].kind === 'update' && s[1].editing === 'est_new1', JSON.stringify(s));
    ok('second Save returns the same id', id2 === 'est_new1', id2);
    ok('no second estimate on the customer', creates(V).length === 1 && V.win._estimates.length === 1, V.win._estimates.length);
    ok('the edit id does not leak past the save', V.win._editingEstimateId == null, V.win._editingEstimateId);
    const id3 = await V.UI.save();
    ok('a third Save still updates it', id3 === 'est_new1' && creates(V).length === 1, JSON.stringify(saves(V)));
    ok('no "which price?" confirm on Save again', !V.calls.some((c) => c[0] === 'confirm'));
  });

  await asection('B. Save as copy makes a new estimate; Save after it updates the copy', async () => {
    const V = loadV2();
    await V.UI.save();
    ok('Save as copy is exposed', typeof V.UI.saveAsCopy === 'function');
    const copyId = await V.UI.saveAsCopy();
    const s = saves(V);
    ok('Save as copy CREATES a new estimate', s.length === 2 && s[1].kind === 'create' && copyId === 'est_new2', JSON.stringify(s));
    ok('the original is still there', !!findEst(V, 'est_new1') && V.win._estimates.length === 2);
    ok('status says it was saved as a copy', /new copy/i.test(V.doc.els.v2saveStatus.textContent), V.doc.els.v2saveStatus.textContent);
    const again = await V.UI.save();
    const s2 = saves(V);
    ok('Save after the copy updates the COPY, not the original', again === 'est_new2' && s2[2].kind === 'update' && s2[2].editing === 'est_new2', JSON.stringify(s2));
    ok('a plain save does not say "copy"', !/copy/i.test(V.doc.els.v2saveStatus.textContent), V.doc.els.v2saveStatus.textContent);

    const F = loadV2({ saveFails: true });
    F.win._v2SavedEstimateId = 'est_keep';
    F.win._estimates = [{ id: 'est_keep', userId: 'u1', updatedAt: ts(5) }];
    const r = await F.UI.saveAsCopy();
    ok('a failed copy returns null', r === null);
    ok('a failed copy keeps Save again pointed at the original', F.win._v2SavedEstimateId === 'est_keep', F.win._v2SavedEstimateId);
  });

  await asection('C. Reopened estimate: Save + Save again update it; Save as copy leaves it alone', async () => {
    const seed = loadV2();
    await seed.UI.save();
    const saved = JSON.parse(JSON.stringify(findEst(seed, 'est_new1')));
    saved.id = 'est_A'; saved.updatedAt = ts(500); saved.createdAt = ts(400);
    const V = loadV2({ estimates: [saved] });
    ok('reopen works', V.T.rehydrateFromSaved('est_A') === true);
    await V.UI.save();
    await V.UI.save();
    const s = saves(V);
    ok('both saves update the reopened estimate', s.length === 2 && s.every((x) => x.kind === 'update' && x.editing === 'est_A'), JSON.stringify(s));
    const before = JSON.stringify(findEst(V, 'est_A'));
    const copyId = await V.UI.saveAsCopy();
    ok('Save as copy creates a new estimate', copyId === 'est_new1' && saves(V)[2].kind === 'create', JSON.stringify(saves(V)));
    ok('the reopened estimate is untouched by the copy', JSON.stringify(findEst(V, 'est_A')) === before);
  });

  await asection('D. Signed / out for signature since the save → Save again refuses; Save as copy works', async () => {
    for (const mark of [{ signatureStatus: 'signed' }, { signedPrice: { fields: { grandTotal: 13000 } } }, { signatureStatus: 'sent' }, { signatureStatus: 'viewed' }]) {
      const label = JSON.stringify(mark).slice(0, 40);
      const V = loadV2();
      await V.UI.save();
      Object.assign(findEst(V, 'est_new1'), mark);
      const r = await V.UI.save();
      ok(label + ': Save again writes nothing', r === null && saves(V).length === 1, JSON.stringify(saves(V)));
      const msg = V.doc.els.v2saveStatus.textContent;
      ok(label + ': the message names Save as copy', /save as copy/i.test(msg), msg);
      ok(label + ': the message says why (signed / out for signature)', /sign/i.test(msg), msg);
      const c = await V.UI.saveAsCopy();
      ok(label + ': Save as copy still saves (a new, unsigned estimate)', c === 'est_new2' && saves(V)[1].kind === 'create', JSON.stringify(saves(V)));
    }
    // Signed BEFORE this builder saved it (reopened from the list): the reopen's
    // first save updates it (the existing R6-2-2 path — bills keep the signed
    // price), so Save again does the same instead of refusing half-way.
    const seed = loadV2();
    await seed.UI.save();
    const signedDoc = JSON.parse(JSON.stringify(findEst(seed, 'est_new1')));
    Object.assign(signedDoc, { id: 'est_S', signatureStatus: 'signed', signedPrice: { fields: { grandTotal: 13000 } }, updatedAt: ts(500) });
    const R = loadV2({ estimates: [signedDoc] });
    R.T.rehydrateFromSaved('est_S');
    await R.UI.save();
    const r2 = await R.UI.save();
    ok('reopened signed estimate: Save again updates it like the first save did', r2 === 'est_S'
      && saves(R).length === 2 && saves(R).every((x) => x.kind === 'update' && x.editing === 'est_S'), JSON.stringify(saves(R)));
    // ...but signed AFTER that save (signed while it was open) → refuses again.
    const R2 = loadV2({ estimates: [Object.assign({}, signedDoc, { id: 'est_O', signatureStatus: 'sent', signedPrice: undefined })] });
    R2.T.rehydrateFromSaved('est_O');
    await R2.UI.save();
    findEst(R2, 'est_O').signatureStatus = 'signed';
    const r3 = await R2.UI.save();
    ok('out for signature at the save, signed since → Save again refuses', r3 === null && saves(R2).length === 1, JSON.stringify(saves(R2)));

    // Declined / voided / expired envelopes are no longer out: Save again updates.
    const V = loadV2();
    await V.UI.save();
    findEst(V, 'est_new1').signatureStatus = 'voided';
    const r = await V.UI.save();
    ok('voided envelope: Save again updates', r === 'est_new1' && saves(V)[1].kind === 'update', JSON.stringify(saves(V)));
  });

  await asection('E. Changed on another device since the save → ask before overwriting', async () => {
    const no = loadV2({ confirm: false });
    await no.UI.save();
    findEst(no, 'est_new1').updatedAt = ts(999999); // another device saved it
    const r = await no.UI.save();
    ok('a "no" refusal is toasted too (the doc viewer can save from another step)', toasts(no).some((m) => /another device/i.test(m)), JSON.stringify(toasts(no)));
    ok('asks the rep', no.calls.some((c) => c[0] === 'confirm' && /another device|changed/i.test(c[1])), JSON.stringify(no.calls.filter((c) => c[0] === 'confirm')));
    ok('"no" writes nothing', r === null && saves(no).length === 1, JSON.stringify(saves(no)));
    const yes = loadV2({ confirm: true });
    await yes.UI.save();
    findEst(yes, 'est_new1').updatedAt = ts(999999);
    const r2 = await yes.UI.save();
    ok('"yes" updates the estimate', r2 === 'est_new1' && saves(yes)[1].kind === 'update', JSON.stringify(saves(yes)));
    const quiet = loadV2();
    await quiet.UI.save();
    await quiet.UI.save();
    ok('no change elsewhere → no question', !quiet.calls.some((c) => c[0] === 'confirm'));
  });

  await asection('F. Saved estimate archived elsewhere (a fresh read says so) → saved as a new one', async () => {
    const V = loadV2();
    await V.UI.save();
    findEst(V, 'est_new1').deleted = true; // archived on another device
    V.win._estimates = [];
    const r = await V.UI.save();
    ok('not written onto the archived estimate', saves(V)[1].kind === 'create' && r === 'est_new2', JSON.stringify(saves(V)));
    ok('the rep is told', toasts(V).some((m) => /new estimate/i.test(m)), JSON.stringify(toasts(V)));
  });

  await asection('I. The checks read the estimate fresh, never the page cache', async () => {
    // loadEstimates failed: the cached list is empty, the estimate is fine.
    const V = loadV2();
    await V.UI.save();
    V.win._estimates = [];
    const r = await V.UI.save();
    ok('empty cache, estimate still there → Save again UPDATES it (no duplicate)', r === 'est_new1' && saves(V)[1].kind === 'update' && creates(V).length === 1, JSON.stringify(saves(V)));
    ok('the check read the estimate itself', V.calls.some((c) => c[0] === 'read' && c[1] === 'est_new1'));

    // Signed per Firestore, unsigned in a stale cache.
    const S = loadV2();
    await S.UI.save();
    S.win._estimates = [Object.assign({}, findEst(S, 'est_new1'))]; // stale copy
    findEst(S, 'est_new1').signatureStatus = 'signed';
    const rs = await S.UI.save();
    ok('stale cache says unsigned, Firestore says signed → refused', rs === null && saves(S).length === 1, JSON.stringify(saves(S)));

    // The read fails → refuse (never "gone", never "unchanged").
    const F = loadV2();
    await F.UI.save();
    F.win.getDoc = async () => { throw new Error('unavailable'); };
    const rf = await F.UI.save();
    ok('a failed read writes nothing (no update, no duplicate)', rf === null && saves(F).length === 1, JSON.stringify(saves(F)));
    ok('a failed read says so, in the status line and a toast', /couldn.t check/i.test(F.doc.els.v2saveStatus.textContent) && toasts(F).some((m) => /couldn.t check/i.test(m)), F.doc.els.v2saveStatus.textContent);
    ok('a failed read keeps Save again pointed at the estimate', F.win._v2SavedEstimateId === 'est_new1');

    // A pending-write / unknown updatedAt → ask, never assume unchanged.
    const P = loadV2({ confirm: false });
    await P.UI.save();
    findEst(P, 'est_new1').updatedAt = null;
    const rp = await P.UI.save();
    ok('unknown updatedAt → asks; "no" writes nothing', rp === null && saves(P).length === 1 && P.calls.some((c) => c[0] === 'confirm'), JSON.stringify(saves(P)));
  });

  await asection('H. Send for Signature / Send to homeowner run the same checks', async () => {
    const A = loadV2();
    await A.UI.save();
    findEst(A, 'est_new1').signatureStatus = 'signed';
    const ra = await A.T.sendForSignature();
    ok('signed since the save: Send for Signature saves nothing', saves(A).length === 1, JSON.stringify(saves(A)));
    ok('signed since the save: nothing is sent', !A.calls.some((c) => c[0] === 'callable') && ra === 'failed', ra);

    const B = loadV2();
    await B.UI.save();
    findEst(B, 'est_new1').signatureStatus = 'sent';
    await B.T.sendForSignature();
    ok('out for signature: Send for Signature re-sends (updates, then sends)', saves(B)[1] && saves(B)[1].kind === 'update' && B.calls.some((c) => c[0] === 'callable'), JSON.stringify(saves(B)));

    const C = loadV2({ confirm: false });
    await C.UI.save();
    findEst(C, 'est_new1').updatedAt = ts(999999);
    await C.T.sendForSignature();
    ok('changed on another device + "no": Send for Signature writes and sends nothing', saves(C).length === 1 && !C.calls.some((c) => c[0] === 'callable'), JSON.stringify(saves(C)));

    const D = loadV2();
    await D.UI.save();
    findEst(D, 'est_new1').signatureStatus = 'signed';
    await D.T.sendToHomeowner();
    ok('signed since the save: Send to homeowner saves nothing and makes no deal', saves(D).length === 1 && !D.calls.some((c) => c[0] === 'deal'), JSON.stringify(saves(D)));

    const E = loadV2();
    await E.UI.save();
    await E.T.sendToHomeowner();
    ok('nothing changed: Send to homeowner updates the same estimate', saves(E)[1] && saves(E)[1].kind === 'update' && saves(E)[1].editing === 'est_new1' && E.calls.some((c) => c[0] === 'deal'), JSON.stringify(saves(E)));
    ok('no edit id left behind', E.win._editingEstimateId == null);
  });

  await asection('K. Save as copy: a double tap makes ONE copy', async () => {
    const V = loadV2();
    await V.UI.save();
    await Promise.all([V.UI.saveAsCopy(), V.UI.saveAsCopy()]);
    ok('one original + one copy', creates(V).length === 2, JSON.stringify(saves(V)));
    ok('the copy button is enabled again after', V.doc.els.v2saveCopyBtn.disabled === false);
  });

  await asection('L. A failed lead stamp-back shows in the status line', async () => {
    const V = loadV2({ leadWarn: 'Estimate saved, but the customer\'s job value / primary estimate did not update.' });
    await V.UI.save();
    ok('status names the lead problem', /did not update/.test(V.doc.els.v2saveStatus.textContent), V.doc.els.v2saveStatus.textContent);
  });

  await asection('M. _saveEstimate (dashboard-bootstrap.module.js): update branch + loadEstimates', async () => {
    const boot = read('docs/pro/js/dashboard-bootstrap.module.js');
    const braceBlock = (src, from) => {
      const open = src.indexOf('{', from); if (open === -1) return null;
      let depth = 0;
      for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(open, i + 1); }
      }
      return null;
    };
    const anchor = 'window._saveEstimate = async (data) =>';
    const at = boot.indexOf(anchor);
    const body = at === -1 ? null : braceBlock(boot, at + anchor.length);
    ok('anchor: window._saveEstimate found', !!body);
    // Module-scope helpers declared just above it (absent on an older build).
    const h = boot.lastIndexOf('const _LEAD_STAMP_WARN', at);
    const helpers = (h !== -1 && at - h < 2000) ? boot.slice(h, at) : '';
    const CER = require(path.join(ROOT, 'functions', 'customer-estimate-rows.js'));
    async function run({ leads, estimates, store, data, editId, failLeadWrite }) {
      const writes = []; const toastsM = []; const asks = [];
      const db = Object.assign({}, store || {});
      Object.keys(leads || {}).forEach((k) => { db['leads/' + k] = Object.assign({}, leads[k]); });
      const win = { _editingEstimateId: editId, _estimates: estimates || [], _user: { uid: 'u1' }, _userClaims: {},
        showToast: (m) => toastsM.push(m),
        nbdConfirm: (m) => { asks.push(m); return Promise.resolve(false); } };
      const api = {
        window: win, db: {},
        doc: (_db, col, id) => ({ path: col + '/' + id }),
        collection: (_db, col) => ({ col }),
        serverTimestamp: () => 'TS',
        getDoc: async (ref) => ({ exists: () => !!db[ref.path], data: () => db[ref.path] }),
        updateDoc: async (ref, patch) => {
          if (failLeadWrite && ref.path.startsWith('leads/')) throw new Error('denied');
          writes.push({ path: ref.path, patch });
          if (db[ref.path]) Object.assign(db[ref.path], patch);
        },
        addDoc: async () => ({ id: 'NEW' }),
        loadEstimates: async () => {},
        _estValue: (e) => CER.estimateValue(e),
        _canStampJobValue: (v) => Number.isFinite(v) && v > 0,
        normalizeStage: (s) => s, S: { NEW: 'new' }, _estimateBumpToContacted: async () => {},
        console: { warn() {}, error() {}, log() {} },
      };
      const names = Object.keys(api);
      const save = new Function(...names, helpers + '\nreturn async (data) => ' + body + ';')(...names.map((k) => api[k]));
      const ret = await save(data);
      return { ret, writes, db, win, toasts: toastsM, asks };
    }
    if (body) {
      const a = await run({ leads: { L1: { jobValue: 0 } }, editId: 'E1', data: { leadId: 'L1', grandTotal: 16200 } });
      ok('update, lead has NO primary → this estimate becomes primary with its value',
        a.db['leads/L1'].primaryEstimateId === 'E1' && a.db['leads/L1'].jobValue === 16200, JSON.stringify(a.writes));
      const b = await run({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 9000 } }, editId: 'E1', data: { leadId: 'L1', grandTotal: 16200 } });
      ok('update, lead\'s primary is ANOTHER estimate → lead left alone', b.db['leads/L1'].primaryEstimateId === 'E9' && b.db['leads/L1'].jobValue === 9000);
      const c = await run({ leads: { L0: { primaryEstimateId: 'E1', jobValue: 14500 }, L1: {} },
        estimates: [{ id: 'E1', leadId: 'L0', grandTotal: 14500 }], editId: 'E1', data: { leadId: 'L1', grandTotal: 16200 } });
      ok('moved to another customer → the old lead no longer points at it', c.db['leads/L0'].primaryEstimateId === null, JSON.stringify(c.writes));
      ok('moved to another customer → the new lead takes it as primary', c.db['leads/L1'].primaryEstimateId === 'E1');
      const d = await run({ leads: { L0: { primaryEstimateId: 'E1' }, L1: {} }, estimates: [],
        store: { 'estimates/E1': { leadId: 'L0', grandTotal: 14500 } }, editId: 'E1', data: { leadId: 'L1', grandTotal: 16200 } });
      ok('empty page cache → the previous lead is read from the estimate itself (old pointer broken)', d.db['leads/L0'].primaryEstimateId === null, JSON.stringify(d.writes));
      const e = await run({ leads: { L1: { primaryEstimateId: 'E1', jobValue: 1 } }, editId: 'E1', data: { leadId: 'L1', grandTotal: 16200 }, failLeadWrite: true });
      ok('lead write fails → the estimate save still returns its id', e.ret === 'E1');
      ok('lead write fails → window._saveEstimateWarning is set and a toast says so', !!e.win._saveEstimateWarning && e.toasts.some((m) => /job value/i.test(m)), JSON.stringify(e.toasts));
      const f = await run({ leads: { L1: {} }, editId: null, data: { leadId: 'L1', grandTotal: 16200 }, failLeadWrite: true });
      ok('create: lead stamp fails → warning set too', f.ret === 'NEW' && !!f.win._saveEstimateWarning);
      const g = await run({ leads: { L1: { primaryEstimateId: 'E1', jobValue: 16200 } }, editId: 'E1', data: { leadId: 'L1', grandTotal: 16200 } });
      ok('a clean save clears the warning', g.win._saveEstimateWarning == null);
      // A new estimate for a customer whose job value is ALREADY that amount (Save as copy,
      // a re-quote at the same price): nothing to choose, so no question, and the pointer moves.
      const h = await run({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 16200 } }, editId: null, data: { leadId: 'L1', grandTotal: 16200 } });
      ok('create, same amount as the customer\'s job value → no question asked', h.asks.length === 0, JSON.stringify(h.asks));
      ok('… and the new estimate still becomes the customer\'s current one',
        h.db['leads/L1'].primaryEstimateId === 'NEW' && h.db['leads/L1'].jobValue === 16200, JSON.stringify(h.writes));
      const i = await run({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 9000 } }, editId: null, data: { leadId: 'L1', grandTotal: 16200 } });
      ok('create, a different amount → the question is still asked', i.asks.length === 1 && /\$9,000/.test(i.asks[0]) && /\$16,200/.test(i.asks[0]), JSON.stringify(i.asks));
      ok('… and a "no" leaves the customer alone', i.db['leads/L1'].primaryEstimateId === 'E9' && i.db['leads/L1'].jobValue === 9000);
      // B5 (repair 2026-12-14): the same price is compared in whole cents, as the lead-sync module does. A float that
      // differs only in its last binary digit is the same price: no question, the job value is not re-stamped.
      const noiseUp = await run({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.5600000000002 } }, editId: null, data: { leadId: 'L1', grandTotal: 1234.56 } });
      ok('create, the customer\'s value is 1234.5600000000002 and the estimate 1234.56 → no question', noiseUp.asks.length === 0, JSON.stringify(noiseUp.asks));
      ok('… the pointer moves and the job value is left exactly as it was (not re-stamped)',
        noiseUp.db['leads/L1'].primaryEstimateId === 'NEW' && noiseUp.db['leads/L1'].jobValue === 1234.5600000000002 && noiseUp.writes.every((w) => !('jobValue' in w.patch)), JSON.stringify(noiseUp.writes));
      const noiseDown = await run({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.56 } }, editId: null, data: { leadId: 'L1', grandTotal: 1234.5600000000002 } });
      ok('the other way round (the estimate carries the noise) → no question either', noiseDown.asks.length === 0 && noiseDown.db['leads/L1'].primaryEstimateId === 'NEW' && noiseDown.writes.every((w) => !('jobValue' in w.patch)), JSON.stringify([noiseDown.asks, noiseDown.writes]));
      const sum = 1234.36 + 0.1 + 0.1;   // 1234.56 in dollars, 1234.5599999999997 as a float
      const noiseSum = await run({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.56 } }, editId: null, data: { leadId: 'L1', grandTotal: sum } });
      ok('a total added up in floats (1234.36 + 0.1 + 0.1) against 1234.56 → no question', sum !== 1234.56 && noiseSum.asks.length === 0 && noiseSum.db['leads/L1'].primaryEstimateId === 'NEW', JSON.stringify(noiseSum.asks));
      const oneCent = await run({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.56 } }, editId: null, data: { leadId: 'L1', grandTotal: 1234.57 } });
      ok('(control) a real difference of one cent is still a different price: the question is asked', oneCent.asks.length === 1 && /\$1,234\.56/.test(oneCent.asks[0]) && /\$1,234\.57/.test(oneCent.asks[0]), JSON.stringify(oneCent.asks));
      ok('(control) … and a "no" leaves the customer alone', oneCent.db['leads/L1'].primaryEstimateId === 'E9' && oneCent.db['leads/L1'].jobValue === 1234.56, JSON.stringify(oneCent.writes));
      const oneCentDown = await run({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.57 } }, editId: null, data: { leadId: 'L1', grandTotal: 1234.5600000000002 } });
      ok('(control) one cent apart, with float noise on top, is still a different price', oneCentDown.asks.length === 1, JSON.stringify(oneCentDown.asks));
    }
    // D7 (review 2026-12-14): the ASSIGN path (_assignEstimateToLead, the list's Assign / Unassign card) had no equal-amount check at all, so
    // assigning an estimate whose total equals the customer's job value to the cent still asked "Use this estimate's $9,400 instead?"
    // (the Save path above stopped asking in F5 and compares whole cents since B5). Same rule here: the amount is already the customer's,
    // so there is nothing to choose and only the pointer moves. The real function, sliced from the file as _saveEstimate is.
    const aAnchor = 'async function _assignEstimateToLead(id, leadId)';
    const aAt = boot.indexOf(aAnchor);
    const aBody = aAt === -1 ? null : braceBlock(boot, aAt + aAnchor.length);
    ok('anchor: _assignEstimateToLead found', !!aBody);
    async function runAssign({ leads, estimate, answer }) {
      const writes = []; const asks = [];
      const db = {};
      Object.keys(leads || {}).forEach((k) => { db['leads/' + k] = Object.assign({}, leads[k]); });
      const win = { _estimates: [Object.assign({ id: 'E1', leadId: null }, estimate)], _leads: [], _user: { uid: 'u1' }, _userClaims: {},
        nbdConfirm: (m) => { asks.push(m); return Promise.resolve(answer === true); } };
      const api = {
        window: win, db: {},
        doc: (_db, col, id) => ({ path: col + '/' + id }),
        serverTimestamp: () => 'TS',
        getDoc: async (ref) => ({ exists: () => !!db[ref.path], data: () => db[ref.path] }),
        updateDoc: async (ref, patch) => { writes.push({ path: ref.path, patch }); if (db[ref.path]) Object.assign(db[ref.path], patch); },
        loadEstimates: async () => {},
        _estValue: (e) => CER.estimateValue(e),
        _usd: (n) => '$' + n.toLocaleString('en-US'),
        _canStampJobValue: (v) => Number.isFinite(v) && v > 0,
        normalizeStage: (x) => x, S: { NEW: 'new' }, _estimateBumpToContacted: async () => {},
        console: { warn() {}, error() {}, log() {} },
      };
      const names = Object.keys(api);
      const assign = new Function(...names, 'return async function (id, leadId) ' + aBody + ';')(...names.map((k) => api[k]));
      const ret = await assign('E1', 'L1');
      return { ret, writes, db, asks };
    }
    if (aBody) {
      const same16 = await runAssign({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 16200 } }, estimate: { grandTotal: 16200 } });
      ok('assign, the estimate\'s total is the customer\'s job value → no question asked', same16.ret === true && same16.asks.length === 0, JSON.stringify(same16.asks));
      ok('… and the estimate still becomes the customer\'s current one, with the job value left exactly as it was (not re-stamped)',
        same16.db['leads/L1'].primaryEstimateId === 'E1' && same16.db['leads/L1'].jobValue === 16200 && same16.writes.filter((w) => w.path === 'leads/L1').every((w) => !('jobValue' in w.patch)), JSON.stringify(same16.writes));
      // Mutation check (2026-12-14): the pointer-only write is the same one the other pointer-only branch makes: both fields, nothing more.
      ok('… the pointer-only write carries the estimate id and the time the customer\'s estimate last changed, and nothing else',
        same16.writes.filter((w) => w.path === 'leads/L1').length === 1 && same16.db['leads/L1'].lastEstimateAt === 'TS'
        && JSON.stringify(Object.keys(same16.writes.find((w) => w.path === 'leads/L1').patch).sort()) === JSON.stringify(['lastEstimateAt', 'primaryEstimateId']), JSON.stringify(same16.writes));
      const aUp = await runAssign({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.5600000000002 } }, estimate: { grandTotal: 1234.56 } });
      ok('assign, 1234.5600000000002 against 1234.56 is the same price (whole cents) → no question, pointer moves, value not re-stamped',
        aUp.asks.length === 0 && aUp.db['leads/L1'].primaryEstimateId === 'E1' && aUp.db['leads/L1'].jobValue === 1234.5600000000002 && aUp.writes.every((w) => !('jobValue' in w.patch)), JSON.stringify([aUp.asks, aUp.writes]));
      const aDown = await runAssign({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.56 } }, estimate: { grandTotal: 1234.5600000000002 } });
      ok('assign, the estimate carries the noise → no question either', aDown.asks.length === 0 && aDown.db['leads/L1'].primaryEstimateId === 'E1' && aDown.writes.every((w) => !('jobValue' in w.patch)), JSON.stringify([aDown.asks, aDown.writes]));
      const aSum = 1234.36 + 0.1 + 0.1;
      const aFloat = await runAssign({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.56 } }, estimate: { grandTotal: aSum } });
      ok('assign, a total added up in floats (1234.36 + 0.1 + 0.1) against 1234.56 → no question', aSum !== 1234.56 && aFloat.asks.length === 0 && aFloat.db['leads/L1'].primaryEstimateId === 'E1', JSON.stringify(aFloat.asks));
      // Controls: a different price is still asked about (in the Assign wording), and a "no" or a "yes" does what it did.
      const aDiff = await runAssign({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 9000 } }, estimate: { grandTotal: 16200 } });
      ok('(control) assign, a different amount → the question is still asked, in the Assign wording', aDiff.asks.length === 1 && /\$9,000/.test(aDiff.asks[0]) && /Use this estimate's \$16,200 instead\?/.test(aDiff.asks[0]), JSON.stringify(aDiff.asks));
      ok('(control) … and a "no" leaves the customer alone', aDiff.db['leads/L1'].primaryEstimateId === 'E9' && aDiff.db['leads/L1'].jobValue === 9000 && aDiff.ret === true, JSON.stringify(aDiff.writes));
      const aYes = await runAssign({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 9000 } }, estimate: { grandTotal: 16200 }, answer: true });
      ok('(control) … and a "yes" takes the estimate\'s price and pointer', aYes.db['leads/L1'].primaryEstimateId === 'E1' && aYes.db['leads/L1'].jobValue === 16200, JSON.stringify(aYes.writes));
      const aCent = await runAssign({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 1234.56 } }, estimate: { grandTotal: 1234.57 } });
      ok('(control) assign, one real cent apart is a different price: asked', aCent.asks.length === 1 && aCent.db['leads/L1'].primaryEstimateId === 'E9', JSON.stringify(aCent.asks));
      const aFirst = await runAssign({ leads: { L1: { jobValue: 0 } }, estimate: { grandTotal: 16200 } });
      ok('(control) assign, a customer with no estimate yet: this one is stamped through, nothing asked', aFirst.asks.length === 0 && aFirst.db['leads/L1'].primaryEstimateId === 'E1' && aFirst.db['leads/L1'].jobValue === 16200, JSON.stringify(aFirst.writes));
      const aZero = await runAssign({ leads: { L1: { primaryEstimateId: 'E9', jobValue: 9000 } }, estimate: { grandTotal: 0 } });
      ok('(control) assign, an estimate with no total never offers to trade a real value for zero: pointer only', aZero.asks.length === 0 && aZero.db['leads/L1'].primaryEstimateId === 'E1' && aZero.db['leads/L1'].jobValue === 9000, JSON.stringify(aZero.writes));
    }
    const la = 'async function loadEstimates()';
    const li = boot.indexOf(la);
    const lbody = li === -1 ? null : braceBlock(boot, li + la.length);
    ok('anchor: loadEstimates found', !!lbody);
    if (lbody) {
      const prior = [{ id: 'E1' }];
      const win = { _user: { uid: 'u1' }, _userClaims: {}, _estimates: prior, dispatchEvent() {} };
      const fn = new Function('window', 'getDocs', 'query', 'collection', 'where', 'db', 'console', 'CustomEvent',
        'return async function () ' + lbody + ';')(win, async () => { throw new Error('unavailable'); },
        () => ({}), () => ({}), () => ({}), {}, { warn() {}, log() {}, error() {} }, function () {});
      await fn();
      ok('a failed estimates read keeps the last good list (never empties it)', win._estimates === prior && win._estimates.length === 1, JSON.stringify(win._estimates));
    }
  });

  await asection('G. Markup + wiring (CSP-safe, V3-placed)', async () => {
    const SRC = read('docs/pro/js/estimate-v2-ui.js');
    // The builder's markup (a template literal), parsed as tags, not matched as text.
    const KIT = require(path.join(ROOT, 'tests/lib/src-kit.js'));
    const btn = KIT.parseTags(SRC).byId('v2saveCopyBtn');
    ok('a "Save as copy" button exists', !!btn && btn.tag === 'button' && btn.text.trim().endsWith('Save as copy'), btn && btn.text);
    const attrNames = btn ? Object.keys(btn.attrs) : [];
    ok('it uses data-action="save-copy" (no inline handler)', !!btn && btn.attr('data-action') === 'save-copy'
      && !attrNames.some((k) => /^on/i.test(k)), JSON.stringify(btn && btn.attrs));
    ok('it ships hidden', !!btn && btn.has('hidden'));
    ok('the delegate routes save-copy to saveAsCopy', /case 'save-copy':\s*saveAsCopy\(\)/.test(SRC));
    ok('the V3 wizard places it with Save', /\['#v2saveCopyBtn', 'finish', 'more'\]/.test(read('docs/pro/js/estimate-v3-wizard.js')));
    const V = loadV2();
    ok('gate seam exposed', typeof V.T.applySaveCopyGate === 'function');
    if (typeof V.T.applySaveCopyGate === 'function') {
      V.T.applySaveCopyGate();
      ok('hidden before anything is saved', V.doc.els.v2saveCopyBtn.hidden === true);
      await V.UI.save();
      ok('shown once the estimate is saved', V.doc.els.v2saveCopyBtn.hidden === false);
    }
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
}
main();
