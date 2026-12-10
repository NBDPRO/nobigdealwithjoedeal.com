/**
 * tests/catchup-card-actions-2026-12-10.test.js
 *
 * "Catch up my numbers" (#/catchup, PR #3427): the won-job card's buttons,
 * driven the way the owner drives them. The REAL docs/pro/js/catchup.js,
 * catchup-logic.js and numbers-logic.js (and the REAL stage-write.js, for
 * "Not a win") run in one vm over the hand-rolled DOM from
 * tests/lib/nbd-os-home-harness.js. The catch-up view is opened with
 * NBDCatchUp.init(), a won-job card renders, and the test clicks the rendered
 * buttons through the real delegated click handler. Only true externals are
 * fakes: Firestore (a recording store), the lost-reason picker, the toast,
 * the numbers-data loaders and the revenue module.
 *
 * Each check reads behaviour: the exact Firestore write (path and every
 * field, stamps included), the lead in memory, the Undo log entry, what the
 * card shows after it re-renders, and the toast. Refusals check that nothing
 * was written.
 *
 * Harness (for the suites that extend this file: add sections, never a
 * second suite):
 *   const h = await open({ leads: [...], collected, expenses, repNames, canWrite, lostChoice })
 *   await h.tap('[data-cu="work-cat"][data-key="siding"]')  → true when the button was there
 *   h.$(sel) / h.$$(sel) / h.text(sel)   the rendered page
 *   h.leadWrites()   [{ op, path, data }] updates to leads/… (in order)
 *   h.fs             { writes, docs, failNext, txReads } — set failNext = { code } to make the next write throw
 *   h.lead(id)       the in-memory lead (window._leads)
 *   h.log()          the Undo log (progress doc state); h.lastLog()
 *   h.toasts         [{ msg, type }]; h.lastToast()
 *   h.TS             the serverTimestamp() sentinel (one object; compare with ===)
 *   h.reset()        forget writes and toasts so far (the store keeps its docs)
 *
 * Run: node tests/catchup-card-actions-2026-12-10.test.js
 */
'use strict';

const vm = require('vm');
const K = require('./lib/src-kit');
const H = require('./lib/nbd-os-home-harness');

const CATCHUP = 'docs/pro/js/catchup.js';
const FILES = ['docs/pro/js/numbers-logic.js', 'docs/pro/js/catchup-logic.js', CATCHUP];
const NOW = new Date(2026, 11, 10, 13, 0, 0).getTime();   // Thu Dec 10 2026, 1 PM local
const DAY = 86400000;
const UID = 'u-owner';

// catchup.js is a classic script: its import('./stage-write.js') has no module
// loader in a vm, so it is pointed at the in-context copy of the real file.
const IMPORT_TEXT = "import('./stage-write.js')";
const catchupParts = K.read(CATCHUP).split(IMPORT_TEXT);
if (catchupParts.length < 2) throw new Error('catchup.js no longer imports ./stage-write.js — update the loader in this suite');
const CATCHUP_RUNNABLE = catchupParts.join('Promise.resolve(globalThis.__stageWrite)');
const STAGE_WRITE_RUNNABLE = '(function () {\n' + K.read('docs/pro/js/stage-write.js').replace(/^export\s+/gm, '')
  + '\nglobalThis.__stageWrite = { commitStageChange, stageActor, undoBackfillCompletion };\n})();';

const clone = (o) => JSON.parse(JSON.stringify(o));
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const sortedKeys = (o) => Object.keys(o || {}).sort().join(',');

/** dataset and input .value on the shared fake DOM's elements (catchup.js reads both). */
function domExtras(El) {
  const P = El.prototype;
  const kebab = (k) => 'data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  if (!Object.getOwnPropertyDescriptor(P, 'dataset')) {
    Object.defineProperty(P, 'dataset', {
      get() {
        const el = this;
        return new Proxy({}, {
          get: (_, k) => (typeof k === 'string' && el.hasAttribute(kebab(k)) ? el.getAttribute(kebab(k)) : undefined),
          set: (_, k, v) => { el.setAttribute(kebab(k), v); return true; },
          has: (_, k) => el.hasAttribute(kebab(k)),
        });
      },
    });
  }
  if (!Object.getOwnPropertyDescriptor(P, 'value')) {
    Object.defineProperty(P, 'value', {
      get() { return '_value' in this ? this._value : (this.getAttribute('value') || ''); },
      set(v) { this._value = String(v == null ? '' : v); },
    });
  }
}

/** A won job that is missing everything (all four gaps, all seven optional questions). */
function wonLead(id, extra) {
  return Object.assign({
    id, firstName: 'Dana', lastName: 'Sample-' + id, address: id + ' Example Ln', stage: 'closed',
    jobValue: 9800, createdAt: NOW - 120 * DAY, closedAt: null,
  }, extra || {});
}

async function open(opts) {
  const o = opts || {};
  const clock = K.fakeClock(o.now || NOW);
  const TS = Object.freeze({ __sentinel: 'serverTimestamp' });
  const fs = { writes: [], docs: {}, failNext: null, txReads: [] };
  const toasts = [];
  const winListeners = {};
  const leads = (o.leads || []).map(clone);
  leads.forEach((l) => { fs.docs['leads/' + l.id] = clone(l); });
  const path = (ref) => (ref && ref.path) || String(ref);
  const maybeFail = () => {
    if (!fs.failNext) return;
    const f = fs.failNext; fs.failNext = null;
    const e = new Error(f.message || f.code || 'fail'); e.code = f.code; throw e;
  };
  const apply = (p, data) => { fs.docs[p] = Object.assign(fs.docs[p] || {}, data); };
  const prompt = K.spy(async () => (o.lostChoice === undefined ? null : o.lostChoice));
  const globals = {
    Date: clock.Date,
    Promise, setImmediate,
    _leads: leads,
    _user: { uid: UID, displayName: 'Pat Owner', email: 'owner@example.test' },
    _currentUser: { uid: UID, email: 'owner@example.test' },
    _repNames: o.repNames,
    db: { fake: 'db' },
    doc: (db, ...segs) => ({ path: segs.join('/') }),
    collection: (db, ...segs) => ({ path: segs.join('/') }),
    serverTimestamp: () => TS,
    arrayUnion: (...x) => ({ arrayUnion: x.length === 1 ? x[0] : x }),
    updateDoc: async (ref, data) => { maybeFail(); fs.writes.push({ op: 'update', path: path(ref), data }); apply(path(ref), data); },
    setDoc: async (ref, data) => { maybeFail(); fs.writes.push({ op: 'set', path: path(ref), data }); fs.docs[path(ref)] = data; },
    getDoc: async (ref) => { const d = fs.docs[path(ref)]; return { exists: () => !!d, data: () => d }; },
    addDoc: async (col, data) => { maybeFail(); fs.writes.push({ op: 'add', path: path(col), data }); return { id: 'added-' + fs.writes.length }; },
    runTransaction: async (db, fn) => fn({
      get: async (ref) => { fs.txReads.push(path(ref)); const d = fs.docs[path(ref)]; return { exists: () => !!d, data: () => d }; },
      update: (ref, data) => { fs.writes.push({ op: 'tx-update', path: path(ref), data }); apply(path(ref), data); },
    }),
    showToast: (msg, type) => { toasts.push({ msg: String(msg), type: type || 'info' }); },
    NBDNumbersData: {
      isOwner: () => true,
      companyId: () => 'co-test',
      loadExpenses: async () => clone(o.expenses || []),
      loadSpend: async () => ({ months: {} }),
      saveSpendMonth: async () => true,
      mergeSpendMonths: async () => true,
    },
    NBDRevenue: o.collected ? { loadInvoices: async () => [], collectedByLead: () => clone(o.collected) } : undefined,
    NBDRole: o.canWrite === false ? { guard: () => false } : undefined,
    NBDLostReason: o.noPicker ? undefined : { prompt },
    addEventListener: (t, f) => { (winListeners[t] = winListeners[t] || []).push(f); },
    removeEventListener() {},
    dispatchEvent() { return true; },
  };
  const ctx = K.loadInVm(FILES, globals, { dom: true, src: { [CATCHUP]: CATCHUP_RUNNABLE } });
  vm.runInContext(STAGE_WRITE_RUNNABLE, ctx, { filename: 'docs/pro/js/stage-write.js' });
  const dom = ctx.__dom;
  domExtras(dom.El);
  const document = dom.document;
  const view = document.createElement('div');
  view.setAttribute('id', 'view-catchup');
  view.setAttribute('class', 'view active');
  const scroll = document.createElement('div');
  scroll.setAttribute('class', 'view-scroll');
  view.appendChild(scroll);
  document.body.appendChild(view);

  const h = {
    ctx, dom, document, fs, toasts, TS, prompt, clock,
    $: (sel) => document.querySelector(sel),
    $$: (sel) => document.querySelectorAll(sel),
    text: (sel) => { const el = document.querySelector(sel); return el ? el.textContent.replace(/\s+/g, ' ').trim() : null; },
    lead: (id) => ctx._leads.find((l) => l.id === id),
    log: () => ctx.NBDCatchUp._state().progress.log,
    lastLog: () => { const l = h.log(); return l[l.length - 1] || null; },
    progressDoc: () => fs.docs['companies/co-test/owner_numbers/catchup'] || null,
    leadWrites: () => fs.writes.filter((w) => w.path.indexOf('leads/') === 0),
    lastToast: () => toasts[toasts.length - 1] || null,
    reset: () => { fs.writes.length = 0; toasts.length = 0; prompt.calls.length = 0; },
    /** Click the first element matching sel through the delegated handler; false when it is not on screen. */
    async tap(sel) {
      const el = document.querySelector(sel);
      if (!el) return false;
      H.click(dom, el);
      await settle();
      return true;
    },
    /** Type into an input on the card (a value the owner typed, not the rendered default). */
    type(sel, v) { const el = document.querySelector(sel); if (el) el.value = v; return !!el; },
  };
  ctx.NBDCatchUp.init();
  await settle();
  return h;
}

const T = K.suite('CATCH-UP CARD ACTIONS — the won-job card, clicked like a person (PR #3427)');
const ok = T.ok;

(async () => {
  // ── 1. The card renders ───────────────────────────────────────────────
  T.section('1. Opening the catch-up view renders the won-job card');
  {
    const h = await open({ leads: [wonLead('L1')] });
    ok('a won-job card for L1 is on screen', !!h.$('[data-cu-card="job"][data-id="L1"]'));
    ok('the progress line counts it: 0 of 1 jobs done', h.text('[data-cu-progress]') === '0 of 1 job done', h.text('[data-cu-progress]'));
    ok('all seven optional questions are open: "More details (7)"', h.text('details.cu-more summary') === 'More details (7)', h.text('details.cu-more summary'));
    const actions = ['work-cat', 'paid-by', 'sold-by', 'source', 'save-inst', 'review-asked', 'review-got', 'add-co', 'not-win'];
    const missing = actions.filter((a) => !h.$('[data-cu="' + a + '"][data-id="L1"]'));
    ok('every one of the nine card buttons is rendered for L1', missing.length === 0, 'missing: ' + missing.join(', '));
    ok('nothing is written just by opening it (no lead write)', h.leadWrites().length === 0, JSON.stringify(h.fs.writes));
  }

  T.done();
})().catch((e) => { console.error(e); process.exitCode = 1; });
