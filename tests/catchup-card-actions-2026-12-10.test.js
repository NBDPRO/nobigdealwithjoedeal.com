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
 *   const h = await open({ leads: [...], collected, expenses, repNames, teamNames, canWrite, lostChoice, noPicker, progress })
 *     collected { leadId: dollars } = payments on file (NBDRevenue); expenses = job costs;
 *     progress = a saved owner_numbers/catchup doc { doneJobs, log } (an Undo entry after a reload);
 *     lostChoice = what the lost-reason picker resolves to (default null = cancelled).
 *   await h.tap('[data-cu="work-cat"][data-key="siding"]')  → true when the button was there
 *   h.$(sel) / h.$$(sel) / h.text(sel)   the rendered page
 *   h.leadWrites()   [{ op, path, data }] updates to leads/… (in order)
 *   h.fs             { writes, docs, failNext, txReads } — set failNext = { code, message? } to make the next write throw
 *                    (no message: a sentence that is not the code, as real Firestore errors have; every write
 *                    holding undefined is refused the way the SDK does, and the suite fails at the end on any)
 *                    A lead that is not in fs.docs (deleted) answers the way production's rules do: getDoc, updateDoc
 *                    and a transaction get() throw permission-denied (the rules read resource.data, which errors on a
 *                    missing doc; measured on the emulator). open({ missingLeadsReadAsAbsent: true }) gives the bare
 *                    SDK shape instead (getDoc exists() === false, updateDoc stores), for a test that needs it.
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
  + '\nglobalThis.__stageWrite = { commitStageChange, stageActor, undoBackfillCompletion, undoLostMove };\n})();';

const clone = (o) => JSON.parse(JSON.stringify(o));
// The Firestore SDK (not set up with ignoreUndefinedProperties) refuses a write holding undefined
// anywhere in it, nested fields and arrays included. The fake refuses it the same way, and every
// refusal is kept here: a swallowed one (saveProgress catches) still fails the suite at the end.
const UNDEF_HITS = [];
function undefinedAt(v, at) {
  if (v === undefined) return at || '(the data)';
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const p = undefinedAt(v[i], at + '[' + i + ']'); if (p) return p; } return null; }
  // A plain object from this realm or the vm's (its prototype is an Object.prototype); Dates and sentinels are values.
  const pr = v && typeof v === 'object' ? Object.getPrototypeOf(v) : undefined;
  if (pr === null || (pr && Object.getPrototypeOf(pr) === null)) {
    for (const k of Object.keys(v)) { const p = undefinedAt(v[k], at ? at + '.' + k : k); if (p) return p; }
  }
  return null;
}
function refuseUndefined(op, p, data) {
  const where = undefinedAt(data, '');
  if (!where) return;
  UNDEF_HITS.push(op + ' ' + p + ': ' + where);
  const e = new Error('Function ' + op + '() called with invalid data. Unsupported field value: undefined (found in field ' + where + ')');
  e.code = 'invalid-argument';
  throw e;
}
// The stage roles the app's pipeline gives these keys (crm-stages.js / functions/stage-roles.js).
const ROLE_OF = {
  lost: 'lost', contract_signed: 'active', crew_scheduled: 'job', install_in_progress: 'job',
  install_complete: 'won', final_photos: 'won', final_payment: 'won', closed: 'won', warranty_repaired: 'won',
};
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
  if (o.progress) fs.docs['companies/co-test/owner_numbers/catchup'] = clone(o.progress);
  const path = (ref) => (ref && ref.path) || String(ref);
  // Production (firestore.rules): a missing lead can't be read or updated: the rules error on resource.data.
  const denyMissingLead = (p) => {
    if (o.missingLeadsReadAsAbsent || p.indexOf('leads/') !== 0 || fs.docs[p]) return;
    const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; throw e;
  };
  const maybeFail = () => {
    if (!fs.failNext) return;
    const f = fs.failNext; fs.failNext = null;
    // A real Firestore error carries a sentence as its message, never just the code: code-reading code is checked for real.
    const e = new Error(f.message || ('Simulated store failure for code ' + f.code)); e.code = f.code; throw e;
  };
  // arrayUnion appends (what Firestore does for a new element); every other value is stored as written.
  const apply = (p, data) => {
    const cur = fs.docs[p] || {};
    Object.keys(data).forEach((k) => {
      const v = data[k];
      if (v && typeof v === 'object' && 'arrayUnion' in v) cur[k] = (Array.isArray(cur[k]) ? cur[k] : []).concat([clone(v.arrayUnion)]);
      else cur[k] = v;
    });
    fs.docs[p] = cur;
  };
  // lostDeferred: the picker stays open until the test calls h.answerPicker(choice) or h.failPicker(err).
  let pickerOpen = null;
  const prompt = K.spy(async () => {
    if (o.lostDeferred) return new Promise((res, rej) => { pickerOpen = { res, rej }; });
    return o.lostChoice === undefined ? null : o.lostChoice;
  });
  // roles: the app's own stamping (dashboard-bootstrap.module.js stamps _stageKey and _stageRole on
  // every loaded lead; window.stageRole is what stage-write.js stamps stageRole with).
  const stageRole = o.roles ? (k) => ROLE_OF[k] || 'active' : undefined;
  if (o.roles) leads.forEach((l) => { l._stageKey = l.stage; l._stageRole = stageRole(l.stage); });
  // hooks: the stage-change side effects stage-write.js calls (drip toast, checklist task, production,
  // Before & After report) as spies, so a test can say which of them a tap set off.
  const hooks = {
    drip: K.spy(() => {}), checklist: K.spy(() => {}), production: K.spy(() => {}), beforeAfter: K.spy(async () => {}),
  };
  const globals = {
    Date: clock.Date,
    Promise, setImmediate,
    _leads: leads,
    _user: { uid: UID, displayName: 'Pat Owner', email: 'owner@example.test' },
    _currentUser: { uid: UID, email: 'owner@example.test' },
    _repNames: o.repNames,
    _teamNames: o.teamNames,
    db: { fake: 'db' },
    doc: (db, ...segs) => ({ path: segs.join('/') }),
    collection: (db, ...segs) => ({ path: segs.join('/') }),
    serverTimestamp: () => TS,
    arrayUnion: (...x) => ({ arrayUnion: x.length === 1 ? x[0] : x }),
    updateDoc: async (ref, data) => { maybeFail(); denyMissingLead(path(ref)); refuseUndefined('updateDoc', path(ref), data); fs.writes.push({ op: 'update', path: path(ref), data }); apply(path(ref), data); },
    setDoc: async (ref, data) => { maybeFail(); refuseUndefined('setDoc', path(ref), data); fs.writes.push({ op: 'set', path: path(ref), data }); fs.docs[path(ref)] = data; },
    getDoc: async (ref) => { denyMissingLead(path(ref)); const d = fs.docs[path(ref)]; return { exists: () => !!d, data: () => d }; },
    addDoc: async (col, data) => { maybeFail(); refuseUndefined('addDoc', path(col), data); fs.writes.push({ op: 'add', path: path(col), data }); return { id: 'added-' + fs.writes.length }; },
    runTransaction: async (db, fn) => { maybeFail(); return fn({
      get: async (ref) => { fs.txReads.push(path(ref)); denyMissingLead(path(ref)); const d = fs.docs[path(ref)]; return { exists: () => !!d, data: () => (d ? clone(d) : d) }; },
      update: (ref, data) => { refuseUndefined('Transaction.update', path(ref), data); fs.writes.push({ op: 'tx-update', path: path(ref), data }); apply(path(ref), data); },
      // set honours { merge: true } the way Firestore does (fields left out are kept); a plain set replaces.
      set: (ref, data, opts) => { refuseUndefined('Transaction.set', path(ref), data); fs.writes.push({ op: 'tx-set', path: path(ref), data, opts }); if (opts && opts.merge) apply(path(ref), data); else fs.docs[path(ref)] = Object.assign({}, data); },
    }); },
    stageRole,
    EmailDrip: o.hooks ? { onStageChange: hooks.drip } : undefined,
    StageChecklist: o.hooks ? { onStageChange: hooks.checklist } : undefined,
    NBDProduction: o.hooks ? { onStageChange: hooks.production } : undefined,
    NBDAutoBeforeAfter: o.hooks ? { onInstallComplete: hooks.beforeAfter } : undefined,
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
    ctx, dom, document, fs, toasts, TS, prompt, clock, hooks,
    async answerPicker(choice) { const p = pickerOpen; pickerOpen = null; if (p) p.res(choice); await settle(); },
    async failPicker(err) { const p = pickerOpen; pickerOpen = null; if (p) p.rej(err); await settle(); },
    hookCalls: () => hooks.drip.calls.length + hooks.checklist.calls.length + hooks.production.calls.length + hooks.beforeAfter.calls.length,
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

/** What Undo says when the job is gone (deleted, or no longer readable by this user). */
const GONE = (label) => 'Can\'t undo "' + label + '": the job is gone, or you no longer have access to it. Removed from the Undo list.';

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

  // ── 2. Kind of work (work-cat) and its Undo ───────────────────────────
  T.section('2. Kind of work: the write, the card after it, and Undo back to the earlier value');
  {
    // 'roofing' is an old free-text value, not one of the six keys, so the question is still asked.
    const h = await open({ leads: [wonLead('L1', { workCategory: 'roofing' })] });
    ok('the Kind of work question is asked while the value is not one of the six', !!h.$('[data-cu="work-cat"][data-key="siding"]'));
    await h.tap('[data-cu="work-cat"][data-key="siding"]');
    const w = h.leadWrites();
    ok('one write, to leads/L1', w.length === 1 && w[0].op === 'update' && w[0].path === 'leads/L1', JSON.stringify(w));
    ok('…with exactly workCategory and updatedAt', w[0] && sortedKeys(w[0].data) === 'updatedAt,workCategory', w[0] && sortedKeys(w[0].data));
    ok('…workCategory is "siding" and updatedAt is the server time', w[0] && w[0].data.workCategory === 'siding' && w[0].data.updatedAt === h.TS);
    ok('the lead in memory says siding', h.lead('L1').workCategory === 'siding');
    const e = h.lastLog();
    ok('the Undo log gets a lead entry that puts "roofing" back', !!e && e.kind === 'lead' && e.leadId === 'L1' && JSON.stringify(e.undo) === '{"workCategory":"roofing"}', JSON.stringify(e));
    ok('…stamped with who and when', !!e && e.by === UID && e.at === NOW);
    ok('…and saved to the owner progress doc', !!h.progressDoc() && h.progressDoc().log.length === 1 && h.progressDoc().log[0].kind === 'lead');
    ok('the toast says Saved ✓', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Saved ✓', type: 'success' }), JSON.stringify(h.lastToast()));
    ok('the card re-renders without the Kind of work question', !h.$('[data-cu="work-cat"]'));
    ok('…and the count drops to "More details (6)"', h.text('details.cu-more summary') === 'More details (6)', h.text('details.cu-more summary'));
    ok('the Undo bar names the answer', h.text('.cu-undo-t') === 'Last: Kind of work: siding — Dana Sample-L1', h.text('.cu-undo-t'));

    h.reset();
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('Undo writes leads/L1 once', u.length === 1 && u[0].path === 'leads/L1', JSON.stringify(u));
    ok('…putting back the earlier value "roofing" (not null)', u[0] && u[0].data.workCategory === 'roofing' && sortedKeys(u[0].data) === 'updatedAt,workCategory', u[0] && JSON.stringify(u[0].data));
    ok('…with a fresh updatedAt', u[0] && u[0].data.updatedAt === h.TS);
    ok('the lead in memory is back to roofing', h.lead('L1').workCategory === 'roofing');
    ok('the entry leaves the Undo log', h.log().length === 0 && h.progressDoc().log.length === 0);
    ok('the question is asked again: "More details (7)"', !!h.$('[data-cu="work-cat"]') && h.text('details.cu-more summary') === 'More details (7)');
    ok('the toast says what was undone', h.lastToast() && h.lastToast().msg === 'Undone: Kind of work: siding — Dana Sample-L1' && h.lastToast().type === 'success', JSON.stringify(h.lastToast()));

    ok('with nothing left to undo, the Undo bar is gone', !h.$('[data-cu="undo"]') && !h.$('.cu-undo-t'));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="work-cat"][data-key="gutters"]');
    h.reset();
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('Undo of a first answer clears it: workCategory null', u.length === 1 && u[0].data.workCategory === null, JSON.stringify(u));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    const btn = h.$('[data-cu="work-cat"][data-key="gutters"]');
    btn.setAttribute('data-key', 'pool_cleaning');
    await h.tap('[data-cu="work-cat"][data-key="pool_cleaning"]');
    ok('an unknown kind of work writes nothing and logs nothing', h.leadWrites().length === 0 && h.log().length === 0, JSON.stringify(h.fs.writes));
    ok('…and the lead keeps no workCategory', h.lead('L1').workCategory === undefined);
  }

  // ── 3. Paid by, sold by ───────────────────────────────────────────────
  T.section('3. Paid by and Sold by');
  {
    const h = await open({ leads: [wonLead('L1')], repNames: { 'u-rep2': 'Sam Rep' } });
    await h.tap('[data-cu="paid-by"][data-key="insurance"]');
    const w = h.leadWrites();
    ok('Paid by Insurance writes jobType "insurance" and updatedAt only', w.length === 1 && w[0].path === 'leads/L1' && sortedKeys(w[0].data) === 'jobType,updatedAt' && w[0].data.jobType === 'insurance' && w[0].data.updatedAt === h.TS, JSON.stringify(w));
    ok('…the lead in memory says insurance', h.lead('L1').jobType === 'insurance');
    ok('…the log can put back "no value" (null)', h.lastLog() && JSON.stringify(h.lastLog().undo) === '{"jobType":null}', JSON.stringify(h.lastLog()));
    ok('…the question is gone and the count is 6', !h.$('[data-cu="paid-by"]') && h.text('details.cu-more summary') === 'More details (6)');

    h.reset();
    const unk = h.$('[data-cu="sold-by"][data-uid="u-rep2"]');
    ok('Sold by offers the teammate the dashboard loaded', !!unk && unk.textContent === 'Sam Rep');
    ok('…and "Me" for the signed-in owner', !!h.$('[data-cu="sold-by"][data-uid="' + UID + '"]') && h.text('[data-cu="sold-by"][data-uid="' + UID + '"]') === 'Me');
    unk.setAttribute('data-uid', 'u-nobody');
    await h.tap('[data-cu="sold-by"][data-uid="u-nobody"]');
    ok('a uid that is not one of the choices writes nothing', h.leadWrites().length === 0 && h.log().length === 1, JSON.stringify(h.fs.writes));

    h.reset();
    await h.tap('[data-cu="sold-by"][data-uid="' + UID + '"]');
    const s = h.leadWrites();
    ok('Sold by Me writes soldByUid = the owner uid and soldByName = the display name',
      s.length === 1 && sortedKeys(s[0].data) === 'soldByName,soldByUid,updatedAt' && s[0].data.soldByUid === UID && s[0].data.soldByName === 'Pat Owner', JSON.stringify(s));
    ok('…the lead in memory has both', h.lead('L1').soldByUid === UID && h.lead('L1').soldByName === 'Pat Owner');
    ok('…the question is gone and the count is 5', !h.$('[data-cu="sold-by"]') && h.text('details.cu-more summary') === 'More details (5)');
    ok('…Saved ✓', h.lastToast() && h.lastToast().msg === 'Saved ✓');
  }
  {
    const h = await open({ leads: [wonLead('L1')], repNames: { 'u-rep2': 'Sam Rep' } });
    await h.tap('[data-cu="sold-by"][data-uid="u-rep2"]');
    const s = h.leadWrites();
    ok('Sold by a teammate writes their uid and name', s.length === 1 && s[0].data.soldByUid === 'u-rep2' && s[0].data.soldByName === 'Sam Rep', JSON.stringify(s));
    h.reset();
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('…and Undo clears both', u.length === 1 && u[0].data.soldByUid === null && u[0].data.soldByName === null && u[0].data.updatedAt === h.TS, JSON.stringify(u));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.$('[data-cu="paid-by"][data-key="cash"]').setAttribute('data-key', 'bitcoin');
    await h.tap('[data-cu="paid-by"][data-key="bitcoin"]');
    ok('an unknown Paid by key writes nothing', h.leadWrites().length === 0 && h.lead('L1').jobType === undefined, JSON.stringify(h.fs.writes));
  }

  // ── 4. Lead source and its Undo (the rule's By/At stamp) ──────────────
  T.section('4. Where the lead came from: the write, and Undo re-answers with a fresh stamp');
  {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="source"][data-key="referral"]');
    const w = h.leadWrites();
    ok('one write to leads/L1', w.length === 1 && w[0].op === 'update' && w[0].path === 'leads/L1', JSON.stringify(w));
    ok('…with exactly the five fields', w[0] && sortedKeys(w[0].data) === 'confirmedSource,confirmedSourceAt,confirmedSourceBy,confirmedSourceNote,updatedAt', w[0] && sortedKeys(w[0].data));
    ok('…confirmedSource referral, note null', w[0] && w[0].data.confirmedSource === 'referral' && w[0].data.confirmedSourceNote === null);
    ok('…By is the signed-in uid, At and updatedAt are the server time', w[0] && w[0].data.confirmedSourceBy === UID && w[0].data.confirmedSourceAt === h.TS && w[0].data.updatedAt === h.TS);
    ok('the lead in memory says referral', h.lead('L1').confirmedSource === 'referral');
    const e = h.lastLog();
    ok('the log gets a source entry with prev null', !!e && e.kind === 'source' && e.leadId === 'L1' && e.prev === null && e.label === 'Source referral — Dana Sample-L1', JSON.stringify(e));
    ok('…saved to the progress doc', h.progressDoc() && h.progressDoc().log.length === 1 && h.progressDoc().log[0].kind === 'source');
    ok('the question is gone, count 6, Saved ✓', !h.$('[data-cu="source"]') && h.text('details.cu-more summary') === 'More details (6)' && h.lastToast().msg === 'Saved ✓');

    h.reset();
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('Undo writes leads/L1 once with the same five fields', u.length === 1 && u[0].path === 'leads/L1' && sortedKeys(u[0].data) === 'confirmedSource,confirmedSourceAt,confirmedSourceBy,confirmedSourceNote,updatedAt', JSON.stringify(u));
    ok('…confirmedSource back to null', u[0] && u[0].data.confirmedSource === null);
    ok('…a fresh stamp: By = the signed-in uid, At = server time', u[0] && u[0].data.confirmedSourceBy === UID && u[0].data.confirmedSourceAt === h.TS && u[0].data.updatedAt === h.TS);
    ok('the lead in memory has no source again', h.lead('L1').confirmedSource === null);
    ok('the question is back (count 7), the log is empty', !!h.$('[data-cu="source"]') && h.text('details.cu-more summary') === 'More details (7)' && h.log().length === 0);
    ok('the toast says what was undone', h.lastToast() && h.lastToast().msg === 'Undone: Source referral — Dana Sample-L1');
  }
  {
    // An earlier answer the card did not write (an old 'thumbtack'), stamped by someone else long ago, is not asked again.
    const OLD_AT = { seconds: 1700000000, nanoseconds: 0 };
    const h = await open({ leads: [wonLead('L1', { confirmedSource: 'thumbtack', confirmedSourceBy: 'u-old-rep', confirmedSourceAt: OLD_AT, confirmedSourceNote: 'from the old CRM' })] });
    ok('a job that already has an answer is not asked again, so the card cannot replace it', !h.$('[data-cu="source"]') && h.leadWrites().length === 0);
  }
  {
    // Undo of a changed answer (an entry saved with prev 'door_knock'), logged a day ago by a teammate; the job still has
    // exactly what that tap wrote (their stamp, an old time, no note). The owner taps Undo.
    const OLD_AT = { seconds: 1700000000, nanoseconds: 0 };
    const entry = { kind: 'source', leadId: 'L1', key: 'google', prev: 'door_knock', label: 'Source google — Dana Sample-L1', at: NOW - DAY, by: 'u-rep2' };
    const h = await open({ leads: [wonLead('L1', { confirmedSource: 'google', confirmedSourceBy: 'u-rep2', confirmedSourceAt: OLD_AT, confirmedSourceNote: null })], progress: { doneJobs: {}, log: [entry] } });
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('Undo puts "door_knock" back', u.length === 1 && u[0].data.confirmedSource === 'door_knock', JSON.stringify(u));
    ok('…stamped by the signed-in owner, not the old writer', u[0] && u[0].data.confirmedSourceBy === UID);
    ok('…at the server time, not the old timestamp', u[0] && u[0].data.confirmedSourceAt === h.TS);
    ok('…and only the five fields', u[0] && sortedKeys(u[0].data) === 'confirmedSource,confirmedSourceAt,confirmedSourceBy,confirmedSourceNote,updatedAt');
    ok('the lead in memory says door_knock again', h.lead('L1').confirmedSource === 'door_knock');
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.failNext = { code: 'permission-denied' };
    await h.tap('[data-cu="source"][data-key="door_knock"]');
    ok('a failed source write shows "Could not save"', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not save: permission-denied', type: 'error' }), JSON.stringify(h.toasts));
    ok('…logs nothing and saves no progress', h.log().length === 0 && h.progressDoc() === null);
    ok('…and leaves the lead and the question as they were', h.lead('L1').confirmedSource === undefined && !!h.$('[data-cu="source"][data-key="door_knock"]'));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.$('[data-cu="source"][data-key="google"]').setAttribute('data-key', 'facebook');
    await h.tap('[data-cu="source"][data-key="facebook"]');
    ok('an unknown source key writes nothing', h.leadWrites().length === 0 && h.log().length === 0, JSON.stringify(h.fs.writes));
  }

  // ── 5. Install dates ──────────────────────────────────────────────────
  T.section('5. Install dates: refusals write nothing, a good pair is saved');
  {
    const h = await open({ leads: [wonLead('L1')] });
    const tries = [
      ['start after finish', '2026-11-20', '2026-11-10', 'Start can\'t be after finish'],
      ['a date after today', '2026-11-20', '2026-12-11', 'Dates can\'t be in the future'],
      ['no date at all', '', '', 'Pick at least one date'],
    ];
    for (const [what, st, fi, msg] of tries) {
      h.reset();
      h.type('[data-cu="inst-start"]', st); h.type('[data-cu="inst-finish"]', fi);
      await h.tap('[data-cu="save-inst"]');
      ok(what + ': nothing written, toast "' + msg + '"', h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg, type: 'error' }), JSON.stringify(h.toasts) + ' ' + JSON.stringify(h.fs.writes));
    }
    ok('…and nothing was logged', h.log().length === 0);

    h.reset();
    h.type('[data-cu="inst-start"]', '2026-11-03');
    await h.tap('[data-cu="save-inst"]');
    const s = h.leadWrites();
    ok('a start date alone is saved as installStartedOn (no finish written)', s.length === 1 && sortedKeys(s[0].data) === 'installStartedOn,updatedAt' && s[0].data.installStartedOn === '2026-11-03', JSON.stringify(s));
    ok('…the question stays (finish still empty) with the start filled in', h.$('[data-cu="inst-start"]') && h.$('[data-cu="inst-start"]').value === '2026-11-03' && h.text('details.cu-more summary') === 'More details (7)');

    h.reset();
    h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-12-10');
    await h.tap('[data-cu="save-inst"]');
    const w = h.leadWrites();
    ok('start + finish (finish today) are saved as ymd strings', w.length === 1 && w[0].path === 'leads/L1' && sortedKeys(w[0].data) === 'installFinishedOn,installStartedOn,updatedAt'
      && w[0].data.installStartedOn === '2026-11-03' && w[0].data.installFinishedOn === '2026-12-10' && w[0].data.updatedAt === h.TS, JSON.stringify(w));
    ok('…the lead in memory has both', h.lead('L1').installStartedOn === '2026-11-03' && h.lead('L1').installFinishedOn === '2026-12-10');
    ok('…the question is gone and the count is 6', !h.$('[data-cu="save-inst"]') && h.text('details.cu-more summary') === 'More details (6)');
    ok('…the log can put the finish back to none', h.lastLog() && h.lastLog().undo && h.lastLog().undo.installFinishedOn === null && h.lastLog().undo.installStartedOn === '2026-11-03', JSON.stringify(h.lastLog()));
  }

  // ── 6. Reviews ────────────────────────────────────────────────────────
  T.section('6. Review asked / review received');
  {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="review-asked"]');
    const a = h.leadWrites();
    ok('"Yes, I asked" writes reviewRequested true only', a.length === 1 && sortedKeys(a[0].data) === 'reviewRequested,updatedAt' && a[0].data.reviewRequested === true, JSON.stringify(a));
    ok('…the question is gone, count 6, Saved ✓', !h.$('[data-cu="review-asked"]') && h.text('details.cu-more summary') === 'More details (6)' && h.lastToast().msg === 'Saved ✓');

    h.reset();
    h.$('[data-cu="review-got"][data-rating="5"]').setAttribute('data-rating', '9');
    await h.tap('[data-cu="review-got"][data-rating="9"]');
    ok('a rating outside 1-5 writes nothing', h.leadWrites().length === 0 && h.log().length === 1, JSON.stringify(h.fs.writes));

    h.reset();
    await h.tap('[data-cu="review-got"][data-rating="4"]');
    const r = h.leadWrites();
    ok('4★ writes reviewReceived true and reviewRating 4', r.length === 1 && sortedKeys(r[0].data) === 'reviewRating,reviewReceived,updatedAt' && r[0].data.reviewReceived === true && r[0].data.reviewRating === 4, JSON.stringify(r));
    ok('…the question is gone, count 5', !h.$('[data-cu="review-got"]') && h.text('details.cu-more summary') === 'More details (5)');
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="review-got"][data-rating="yes"]');
    const r = h.leadWrites();
    ok('"Got one" writes reviewReceived true with no rating', r.length === 1 && sortedKeys(r[0].data) === 'reviewReceived,updatedAt' && r[0].data.reviewReceived === true, JSON.stringify(r));
  }

  // ── 7. Change order (the button; money rules are their own section) ───
  T.section('7. Change order button');
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    ok('no description: nothing written, "Say what changed"', h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Say what changed', type: 'error' }), JSON.stringify(h.toasts));
    h.reset();
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '');
    await h.tap('[data-cu="add-co"]');
    ok('no amount: nothing written, "Type the dollar amount"', h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Type the dollar amount', type: 'error' }), JSON.stringify(h.toasts));
    h.reset();
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('Extra vent $250 on a $9,800 job: one write with the list, the original and the new value',
      w.length === 1 && w[0].path === 'leads/L1' && sortedKeys(w[0].data) === 'changeOrders,jobValue,originalJobValue,updatedAt'
      && JSON.stringify(w[0].data.changeOrders) === JSON.stringify([{ label: 'Extra vent', cents: 25000, at: NOW }])
      && w[0].data.originalJobValue === 9800 && w[0].data.jobValue === 10050, JSON.stringify(w));
    ok('…toast "Change order added ✓"', h.lastToast() && h.lastToast().msg === 'Change order added ✓');
    ok('…the card lists it, not signed yet', h.text('.cu-list li') === 'Extra vent — $250 Mark approved in writing', h.text('.cu-list li'));
  }

  {
    // A change order goes on a bill once both signed it (2026-12-28).
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    h.reset();
    await h.tap('[data-cu="co-signed"]');
    const w = h.leadWrites();
    ok('Mark approved in writing: one write of the list, the price untouched', w.length === 1 && sortedKeys(w[0].data) === 'changeOrders,updatedAt'
      && w[0].data.changeOrders[0].signed === true && w[0].data.changeOrders[0].cents === 25000 && h.lead('L1').jobValue === 10050, JSON.stringify(w));
    ok('…the card says so', h.text('.cu-list li') === 'Extra vent — $250 Approved in writing', h.text('.cu-list li'));
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('…Undo takes the mark off and keeps the change order', h.lead('L1').changeOrders.length === 1 && !h.lead('L1').changeOrders[0].signed && h.lead('L1').jobValue === 10050, JSON.stringify(h.lead('L1').changeOrders));
  }
  {
    const h = await open({ leads: [wonLead('L1', { jobValue: 10050, originalJobValue: 9800, changeOrders: [{ label: 'Extra vent', cents: 25000, at: 1 }] })] });
    h.fs.docs['leads/L1'].changeOrders = [{ label: 'Drip edge', cents: 40000, at: 2 }];
    await h.tap('[data-cu="co-signed"]');
    ok('the list changed on another phone: nothing is marked', h.leadWrites().length === 0, JSON.stringify(h.leadWrites()));
  }

  // ── 8. Not a win (the button; the stage move is its own section) ──────
  T.section('8. Not a win button');
  {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('Not a win asks the lost-reason picker about this job', h.prompt.calls.length === 1 && h.prompt.calls[0][0] && h.prompt.calls[0][0].id === 'L1', JSON.stringify(h.prompt.calls));
    ok('…cancelling the picker writes nothing and logs nothing', h.fs.writes.length === 0 && h.log().length === 0, JSON.stringify(h.fs.writes));
    ok('…and the card is still there', !!h.$('[data-cu-card="job"][data-id="L1"]'));
  }
  {
    const h = await open({ leads: [wonLead('L1')], noPicker: true });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('with no picker loaded: "Reload the page and try again", nothing written', h.fs.writes.length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Reload the page and try again', type: 'error' }), JSON.stringify(h.toasts));
  }

  // ── 9. A user who cannot write ────────────────────────────────────────
  T.section('9. A user who cannot write (NBDRole.guard() false) writes nothing');
  {
    const h = await open({ leads: [wonLead('L1')], canWrite: false });
    const taps = [
      ['Kind of work', async () => h.tap('[data-cu="work-cat"][data-key="siding"]')],
      ['Paid by', async () => h.tap('[data-cu="paid-by"][data-key="cash"]')],
      ['Sold by', async () => h.tap('[data-cu="sold-by"][data-uid="' + UID + '"]')],
      ['Source', async () => h.tap('[data-cu="source"][data-key="referral"]')],
      ['Install dates', async () => { h.type('[data-cu="inst-start"]', '2026-11-03'); return h.tap('[data-cu="save-inst"]'); }],
      ['Review asked', async () => h.tap('[data-cu="review-asked"]')],
      ['Review received', async () => h.tap('[data-cu="review-got"][data-rating="5"]')],
      ['Change order', async () => { h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250'); return h.tap('[data-cu="add-co"]'); }],
    ];
    for (const [what, go] of taps) {
      h.reset();
      const there = await go();
      ok(what + ': no write, no log, no "Saved" toast', there && h.fs.writes.length === 0 && h.log().length === 0 && !h.toasts.some((t) => t.type === 'success'),
        (there ? '' : 'button not on screen; ') + JSON.stringify(h.fs.writes) + ' ' + JSON.stringify(h.toasts));
    }
    ok('…and the lead in memory is untouched', JSON.stringify(h.lead('L1')) === JSON.stringify(wonLead('L1')), JSON.stringify(h.lead('L1')));
  }
  {
    const entry = { kind: 'source', leadId: 'L1', prev: null, label: 'Source referral — Dana Sample-L1', at: NOW - DAY, by: UID };
    const h = await open({ leads: [wonLead('L1', { confirmedSource: 'referral' })], canWrite: false, progress: { doneJobs: {}, log: [entry] } });
    ok('a saved Undo entry shows in the Undo bar after a reload', h.text('.cu-undo-t') === 'Last: Source referral — Dana Sample-L1', h.text('.cu-undo-t'));
    await h.tap('[data-cu="undo"]');
    ok('…a read-only user tapping Undo writes nothing and keeps the entry', h.fs.writes.length === 0 && h.log().length === 1, JSON.stringify(h.fs.writes));
  }
  {
    const entry = { kind: 'source', leadId: 'L1', prev: 'door_knock', label: 'Source referral — Dana Sample-L1', at: NOW - DAY, by: UID };
    const h = await open({ leads: [wonLead('L1', { confirmedSource: 'referral' })], progress: { doneJobs: {}, log: [entry] } });
    h.fs.failNext = { code: 'unavailable' };
    await h.tap('[data-cu="undo"]');
    ok('an Undo whose write fails says "Could not undo" and keeps the entry', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo: unavailable', type: 'error' }) && h.log().length === 1, JSON.stringify(h.toasts));
    ok('…and the lead keeps its answer', h.lead('L1').confirmedSource === 'referral');
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('tapping Undo again (write works) puts the logged "door_knock" back with a fresh stamp', h.leadWrites().length === 1 && h.leadWrites()[0].data.confirmedSource === 'door_knock'
      && h.leadWrites()[0].data.confirmedSourceBy === UID && h.leadWrites()[0].data.confirmedSourceAt === h.TS && h.lead('L1').confirmedSource === 'door_knock', JSON.stringify(h.fs.writes));
  }

  // ── 10. Optional questions: only while empty, never toward "jobs done" ─
  T.section('10. The optional questions only show while empty and never count toward "jobs done"');
  {
    const done = wonLead('L2', { closedAt: NOW - 30 * DAY, soldTier: 'better' });
    const h = await open({ leads: [wonLead('L1'), done], collected: { L2: 9800 }, expenses: [{ id: 'e1', leadId: 'L2', amountCents: 400000, category: 'materials' }] });
    ok('a job with nothing missing counts as done although all seven optional questions are empty', h.text('[data-cu-progress]') === '1 of 2 jobs done', h.text('[data-cu-progress]'));
    ok('…the tab says 1/2', h.text('[data-cu="tab"][data-tab="jobs"] .cu-tab-s') === '1/2', h.text('[data-cu="tab"][data-tab="jobs"] .cu-tab-s'));
    ok('…and the card on screen is the other job, L1', !!h.$('[data-cu-card="job"][data-id="L1"]') && !h.$('[data-cu-card="job"][data-id="L2"]'));
    for (const sel of ['[data-cu="work-cat"][data-key="siding"]', '[data-cu="paid-by"][data-key="cash"]', '[data-cu="source"][data-key="door_knock"]', '[data-cu="review-asked"]']) await h.tap(sel);
    ok('answering four optional questions on L1 writes four times', h.leadWrites().length === 4, JSON.stringify(h.leadWrites().map((w) => sortedKeys(w.data))));
    ok('…and does not make it done: still 1 of 2', h.text('[data-cu-progress]') === '1 of 2 jobs done' && !!h.$('[data-cu-card="job"][data-id="L1"]'), h.text('[data-cu-progress]'));
    ok('…"More details (3)" counts only what is still empty', h.text('details.cu-more summary') === 'More details (3)', h.text('details.cu-more summary'));
  }
  {
    const full = wonLead('L1', {
      workCategory: 'siding', jobType: 'cash', soldByUid: 'u-rep2', confirmedSource: 'referral',
      installStartedOn: '2026-11-01', installFinishedOn: '2026-11-02', reviewRequested: true, reviewReceived: true,
    });
    const h = await open({ leads: [full] });
    ok('a job with every optional answer on file shows no "More details" at all', !!h.$('[data-cu-card="job"][data-id="L1"]') && !h.$('details.cu-more'));
    const gone = ['work-cat', 'paid-by', 'sold-by', 'source', 'save-inst', 'review-asked', 'review-got'].filter((a) => h.$('[data-cu="' + a + '"]'));
    ok('…and none of the seven optional buttons', gone.length === 0, gone.join(', '));
    ok('…while Change orders and Not a win stay', !!h.$('[data-cu="add-co"]') && !!h.$('[data-cu="not-win"]'));
  }

  // ── 11. Not a win: the stage move ─────────────────────────────────────
  // A won job the way the app holds it: a manual close date months ago, an install-complete date,
  // a stage history, an answer already given on the card. The board's role stamping is on (roles).
  const PRICE = { key: 'price', note: 'Too high', fields: { lostReasonKey: 'price', lostReason: 'Price — Too high', lostReasonNote: 'Too high' } };
  const HIST0 = { from: 'install_complete', to: 'closed', timestamp: '2026-05-02T15:00:00.000Z', user: 'owner@example.test', by: UID };
  const closedJob = (id, extra) => wonLead(id, Object.assign({
    stage: 'closed', stageRole: 'won', closedAt: NOW - 300 * DAY, closedAtSource: 'manual', stageStartedAt: NOW - 200 * DAY,
    installCompletedAt: NOW - 210 * DAY, stageHistory: [HIST0], workCategory: 'siding',
  }, extra || {}));
  const noUpdatedAt = (d) => { const c = Object.assign({}, d); delete c.updatedAt; return c; };

  T.section('11. Not a win: the real stage move, the lead in memory, the screen and the log');
  {
    const h = await open({ leads: [closedJob('L1'), closedJob('L2')], roles: true, hooks: true, lostChoice: PRICE });
    ok('the card on screen is L1', !!h.$('[data-cu-card="job"][data-id="L1"]'));
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    const w = h.leadWrites();
    ok('one lead write, inside a transaction that read leads/L1 first', w.length === 1 && w[0].op === 'tx-update' && w[0].path === 'leads/L1' && h.fs.txReads.indexOf('leads/L1') !== -1, JSON.stringify(w));
    const d = (w[0] && w[0].data) || {};
    const ev = d.stageHistory && d.stageHistory.arrayUnion;
    ok('commitStageChange ran from the lead\'s stage (closed) to lost: stage, stageRole, history', d.stage === 'lost' && d.stageRole === 'lost'
      && ev && ev.from === 'closed' && ev.to === 'lost' && ev.by === UID && ev.lostReason === 'Price — Too high', JSON.stringify(d));
    ok('…the three lost fields picked in the prompt reach the lead document', h.fs.docs['leads/L1'].lostReasonKey === 'price'
      && h.fs.docs['leads/L1'].lostReason === 'Price — Too high' && h.fs.docs['leads/L1'].lostReasonNote === 'Too high', JSON.stringify(h.fs.docs['leads/L1']));
    ok('…and the lost move stamps the close date and stage start (the board\'s lost move does the same)', d.closedAt === h.TS && d.stageStartedAt === h.TS);
    const l = h.lead('L1');
    ok('the lead in memory is lost the way the app stamps it (stage, _stageKey, _stageRole, stageRole, reason)', l.stage === 'lost' && l._stageKey === 'lost'
      && l._stageRole === 'lost' && l.stageRole === 'lost' && l.lostReasonKey === 'price' && l.lostReason === 'Price — Too high', JSON.stringify(l));
    ok('the card leaves the won deck at once: L2 is on screen, L1 is not', !h.$('[data-cu-card="job"][data-id="L1"]') && !!h.$('[data-cu-card="job"][data-id="L2"]'));
    ok('…and the progress line counts one job', /of 1 job/.test(h.text('[data-cu-progress]') || ''), h.text('[data-cu-progress]'));
    const e = h.lastLog();
    ok('the log gets kind "stage" with the stage it came from', e && e.kind === 'stage' && e.leadId === 'L1' && e.from === 'closed' && e.label === 'Not a win: Dana Sample-L1', JSON.stringify(e));
    ok('…saved to the progress doc', h.progressDoc() && h.progressDoc().log.length === 1 && h.progressDoc().log[0].kind === 'stage');
    ok('…toast "Moved to Lost ✓ (Undo is at the top)"', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Moved to Lost ✓ (Undo is at the top)', type: 'success' }), JSON.stringify(h.toasts));
    ok('a second tap cannot happen: no Not a win button for L1 is left on screen', !h.$('[data-cu="not-win"][data-id="L1"]'));
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    h.fs.docs['leads/L1'].stage = 'final_payment';   // someone moved it on another phone
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('STAGE_RACE_LOST: "Someone else moved this job first. Reload to see it."', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Someone else moved this job first. Reload to see it.', type: 'error' }), JSON.stringify(h.toasts));
    ok('…nothing written to the lead, nothing logged', h.leadWrites().length === 0 && h.log().length === 0, JSON.stringify(h.fs.writes));
    ok('…and the lead in memory is untouched', h.lead('L1').stage === 'closed' && h.lead('L1')._stageRole === 'won' && !h.lead('L1').lostReasonKey);
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('cancelling the lost-reason prompt writes nothing', h.prompt.calls.length === 1 && h.fs.writes.length === 0 && h.log().length === 0, JSON.stringify(h.fs.writes));
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE, noPicker: true });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('no lost-reason picker loaded: nothing written', h.fs.writes.length === 0 && h.log().length === 0, JSON.stringify(h.fs.writes));
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE, canWrite: false });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('a user who cannot write: nothing written, nothing logged, the lead stays won', h.fs.writes.length === 0 && h.log().length === 0 && h.lead('L1').stage === 'closed', JSON.stringify(h.fs.writes));
  }

  // ── 12. Undo of Not a win is a restore ───────────────────────────────
  T.section('12. Undo of Not a win puts back exactly what the lost move changed, and nothing else happens');
  let savedProgress = null, lostDoc = null;
  {
    const h = await open({ leads: [closedJob('L1')], roles: true, hooks: true, lostChoice: PRICE });
    const before = clone(h.fs.docs['leads/L1']);
    const memBefore = clone(h.lead('L1'));
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    savedProgress = clone(h.progressDoc()); lostDoc = clone(h.fs.docs['leads/L1']);
    h.reset();
    const hooksBefore = h.hookCalls();
    await h.tap('[data-cu="undo"]');
    const w = h.leadWrites();
    ok('Undo is one lead write and nothing else (no note, no task, no history entry)', w.length === 1 && h.fs.writes.filter((x) => x.path.indexOf('leads/') !== 0 && x.path.indexOf('owner_numbers') === -1).length === 0, JSON.stringify(h.fs.writes.map((x) => x.op + ' ' + x.path)));
    const after = h.fs.docs['leads/L1'];
    ok('the lead document is back exactly as before the tap (every field; only updatedAt is new)', JSON.stringify(noUpdatedAt(after)) === JSON.stringify(before) && after.updatedAt === h.TS,
      JSON.stringify({ before, after }));
    ok('…close date, install-complete date and stage start are the old ones (not today)', after.closedAt === NOW - 300 * DAY && after.installCompletedAt === NOW - 210 * DAY && after.stageStartedAt === NOW - 200 * DAY);
    ok('…the lost fields are gone, not left as blanks', !('lostReasonKey' in after) && !('lostReason' in after) && !('lostReasonNote' in after), JSON.stringify(after));
    ok('…the stage history is the one it had (the lost entry is taken off, no undo entry added)', JSON.stringify(after.stageHistory) === JSON.stringify([HIST0]), JSON.stringify(after.stageHistory));
    ok('Undo set off no stage-change side effect (drip, checklist task, production, Before & After)', h.hookCalls() === hooksBefore, JSON.stringify({ drip: h.hooks.drip.calls, checklist: h.hooks.checklist.calls }));
    ok('the lead in memory is back as it was, answers intact', JSON.stringify(h.lead('L1')) === JSON.stringify(memBefore), JSON.stringify({ now: h.lead('L1'), was: memBefore }));
    ok('the card is back in the won deck', !!h.$('[data-cu-card="job"][data-id="L1"]'));
    ok('the log is empty and the toast says what was undone', h.log().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Undone: Not a win: Dana Sample-L1', type: 'success' }), JSON.stringify(h.toasts));
  }
  {
    // After a reload: the leads come back from Firestore (lost, stamped lost), the Undo entry from the progress doc.
    const reloaded = Object.assign({ id: 'L1' }, clone(lostDoc));
    const h = await open({ leads: [reloaded], roles: true, hooks: true, progress: savedProgress });
    ok('after a reload the lost job is not in the won deck and Undo offers it', !h.$('[data-cu-card="job"][data-id="L1"]') && h.text('.cu-undo-t') === 'Last: Not a win: Dana Sample-L1', h.text('.cu-undo-t'));
    await h.tap('[data-cu="undo"]');
    const after = h.fs.docs['leads/L1'];
    ok('…Undo after the reload restores the document exactly', JSON.stringify(noUpdatedAt(after)) === JSON.stringify(Object.assign({ id: 'L1' }, closedJob('L1'))), JSON.stringify(after));
    ok('…and the card is back in the won deck, not the Lost deck', !!h.$('[data-cu-card="job"][data-id="L1"]') && h.lead('L1')._stageRole === 'won' && h.lead('L1').stage === 'closed', JSON.stringify(h.lead('L1')));
    ok('…with no side effect', h.hookCalls() === 0 && h.fs.writes.filter((x) => x.op === 'add').length === 0);
  }

  // ── 13. Finished stages: no Not a win, and no Undo can land there ────
  // Entering these stages is what the server acts on: Install Done drafts the final invoice, Install Done /
  // Final Photos / Warranty Repaired email the homeowner "the work is done", Crew Scheduled drafts the
  // crew-date email. Catch-up must never cause such an entry (review H2).
  const FINISHED = ['crew_scheduled', 'install_complete', 'final_photos', 'warranty_repaired'];
  T.section('13. A job on a finished stage: no Not a win, one plain line, and nothing a tap can move onto that stage');
  for (const st of FINISHED) {
    const h = await open({ leads: [closedJob('L1', { stage: st, stageRole: ROLE_OF[st] })], roles: true, lostChoice: PRICE });
    ok(st + ': the card shows without a Not a win button', !!h.$('[data-cu-card="job"][data-id="L1"]') && !h.$('[data-cu="not-win"]'));
    ok(st + ': …and says "This job is finished. To mark it lost, open the job."', h.text('[data-cu-finished]') === 'This job is finished. To mark it lost, open the job.', h.text('[data-cu-finished]'));
  }
  {
    const h = await open({ leads: [closedJob('L1', { stage: 'install_complete', stageRole: 'won' })], roles: true, hooks: true, lostChoice: PRICE });
    h.$('[data-cu="skip-job"]').setAttribute('data-cu', 'not-win');   // a stale or tampered button
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('a Not a win tap that reaches the handler anyway: no picker, no write, the plain line as a toast', h.prompt.calls.length === 0 && h.fs.writes.length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job is finished. To mark it lost, open the job.', type: 'info' }), JSON.stringify(h.toasts));
  }
  {
    // An Undo entry saved before this fix has no snapshot; Undo used to move the job back with a fresh stage move.
    const old = { kind: 'stage', leadId: 'L1', from: 'install_complete', label: 'Not a win: Dana Sample-L1', at: NOW - DAY, by: UID };
    const lostNow = closedJob('L1', { stage: 'lost', stageRole: 'lost', lostReasonKey: 'price', lostReason: 'Price' });
    const h = await open({ leads: [lostNow], roles: true, hooks: true, progress: { doneJobs: {}, log: [old] } });
    await h.tap('[data-cu="undo"]');
    ok('an old Undo entry with no snapshot never moves the job: no lead write, no side effect', h.leadWrites().length === 0 && h.hookCalls() === 0, JSON.stringify(h.fs.writes));
    ok('…it leaves the Undo list and the owner is told where to fix it', h.log().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({
      msg: 'Can\'t undo "Not a win: Dana Sample-L1" here. Open the job to set its stage. Removed from the Undo list.', type: 'error' }), JSON.stringify(h.toasts));
  }
  {
    const forged = { kind: 'stage', leadId: 'L1', from: 'closed', label: 'Not a win: Dana Sample-L1', at: NOW - DAY, by: UID,
      snap: { keys: ['stage', 'stageRole'], prev: { stage: 'install_complete', stageRole: 'won' }, token: '2026-12-09T13:00:00.000Z' } };
    const lostNow = closedJob('L1', { stage: 'lost', stageRole: 'lost', stageHistory: [HIST0, { from: 'install_complete', to: 'lost', timestamp: '2026-12-09T13:00:00.000Z' }] });
    const h = await open({ leads: [lostNow], roles: true, progress: { doneJobs: {}, log: [forged] } });
    await h.tap('[data-cu="undo"]');
    ok('an Undo entry whose snapshot points at Install Done writes nothing and leaves the list', h.leadWrites().length === 0 && h.log().length === 0 && h.fs.docs['leads/L1'].stage === 'lost', JSON.stringify(h.fs.writes));
  }
  {
    // Every button on every card, then Undo until the list is empty: no write ever sets a finished stage.
    const leads = [closedJob('A1'), closedJob('A2', { stage: 'final_payment', stageRole: 'won' }), closedJob('A3', { stage: 'install_in_progress', stageRole: 'job' })]
      .concat(FINISHED.map((st, i) => closedJob('F' + i, { stage: st, stageRole: ROLE_OF[st] })));
    const h = await open({ leads, roles: true, hooks: true, lostChoice: PRICE });
    const all = [];
    for (let round = 0; round < 12; round++) {
      const card = h.$('[data-cu-card="job"]');
      if (!card) break;
      const id = card.getAttribute('data-id');
      for (const sel of ['[data-cu="work-cat"][data-key="siding"]', '[data-cu="paid-by"][data-key="cash"]', '[data-cu="source"][data-key="referral"]', '[data-cu="review-asked"]']) await h.tap(sel + '[data-id="' + id + '"]');
      if (!(await h.tap('[data-cu="not-win"][data-id="' + id + '"]'))) await h.tap('[data-cu="skip-job"][data-id="' + id + '"]');
    }
    for (let i = 0; i < 40 && h.log().length; i++) await h.tap('[data-cu="undo"]');
    h.fs.writes.forEach((w) => all.push(w));
    const bad = all.filter((w) => w.path.indexOf('leads/') === 0 && w.data && FINISHED.indexOf(w.data.stage) !== -1);
    ok('every tap and every Undo on a mixed deck: no lead write sets a finished stage', bad.length === 0, JSON.stringify(bad));
    ok('…Not a win ran on the three open jobs and all three came back', all.filter((w) => w.op === 'tx-update').length === 3 && all.filter((w) => w.op === 'tx-set').length === 3
      && ['A1', 'A2', 'A3'].every((id) => h.fs.docs['leads/' + id].stage !== 'lost'), JSON.stringify(all.filter((w) => w.op.indexOf('tx') === 0).map((w) => w.op + ' ' + w.path)));
    ok('…and no stage-entry hook ever saw a finished stage', [h.hooks.drip, h.hooks.checklist, h.hooks.production].every((s) => s.calls.every((c) => FINISHED.indexOf(c[2]) === -1)) && h.hooks.beforeAfter.calls.length === 0,
      JSON.stringify(h.hooks.checklist.calls));
  }

  // ── 14. A stage Undo that cannot run does not block the list ─────────
  T.section('14. A Not a win Undo that cannot run says so plainly and leaves earlier entries undoable');
  {
    const h = await open({ leads: [closedJob('L1', { workCategory: undefined })], roles: true, lostChoice: PRICE });
    await h.tap('[data-cu="work-cat"][data-key="roof_repair"][data-id="L1"]');
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('two entries: kind of work, then Not a win', h.log().length === 2 && h.log()[0].kind === 'lead' && h.log()[1].kind === 'stage', JSON.stringify(h.log().map((e) => e.kind)));
    // Someone moves the job on another phone after the Not a win.
    const d = h.fs.docs['leads/L1'];
    d.stage = 'closed'; d.stageHistory = d.stageHistory.concat([{ from: 'lost', to: 'closed', timestamp: '2026-12-10T13:05:00.000Z' }]);
    const moved = clone(d);
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('Undo of the Not a win: nothing written (the other phone\'s move stands)', h.leadWrites().length === 0 && JSON.stringify(h.fs.docs['leads/L1']) === JSON.stringify(moved), JSON.stringify(h.fs.writes));
    ok('…"Can\'t undo …: the job was changed since. Open the job to set its stage. Removed from the Undo list."', JSON.stringify(h.lastToast()) === JSON.stringify({
      msg: 'Can\'t undo "Not a win: Dana Sample-L1": the job was changed since. Open the job to set its stage. Removed from the Undo list.', type: 'error' }), JSON.stringify(h.toasts));
    ok('…the entry left the list, also in the saved progress doc', h.log().length === 1 && h.progressDoc().log.length === 1 && h.progressDoc().log[0].kind === 'lead');
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('the earlier entry (kind of work) can still be undone', h.leadWrites().length === 1 && h.leadWrites()[0].data.workCategory === null && h.log().length === 0, JSON.stringify(h.fs.writes));
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    h.reset();
    h.fs.failNext = { code: 'unavailable', message: 'Failed to get document because the client is offline.' };
    await h.tap('[data-cu="undo"]');
    // A dropped signal is not a reason to lose the only exact Undo: the entry stays so a second tap can run it.
    ok('an Undo whose transaction fails with a network error: "Could not undo … (unavailable). Try again." and the entry stays', JSON.stringify(h.lastToast()) === JSON.stringify({
      msg: 'Could not undo "Not a win: Dana Sample-L1" (unavailable). Try again.', type: 'error' }) && h.log().length === 1 && h.progressDoc().log.length === 1, JSON.stringify(h.toasts));
    ok('…the job stays lost in Firestore and in memory (nothing half-undone)', h.fs.docs['leads/L1'].stage === 'lost' && h.lead('L1').stage === 'lost' && h.lead('L1')._stageRole === 'lost');
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('…and the second tap restores the job exactly', h.fs.docs['leads/L1'].stage === 'closed' && h.fs.docs['leads/L1'].closedAt === NOW - 300 * DAY && h.log().length === 0 && h.lastToast().msg === 'Undone: Not a win: Dana Sample-L1', JSON.stringify(h.toasts));
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    h.reset();
    h.fs.failNext = { code: 'permission-denied' };
    await h.tap('[data-cu="undo"]');
    ok('an Undo refused for good (permission-denied) still leaves the list, so earlier entries stay undoable, and says the job is gone or out of reach',
      JSON.stringify(h.lastToast()) === JSON.stringify({ msg: GONE('Not a win: Dana Sample-L1'), type: 'error' }) && h.log().length === 0, JSON.stringify(h.toasts));
  }

  // ── 15. The busy flag around the lost-reason picker ──────────────────
  T.section('15. While the lost-reason picker is open, other taps wait; cancel or an error frees the card');
  {
    const h = await open({ leads: [closedJob('L1', { workCategory: undefined })], roles: true, lostDeferred: true });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('a double tap on Not a win opens the picker once', h.prompt.calls.length === 1, String(h.prompt.calls.length));
    await h.tap('[data-cu="work-cat"][data-key="roof_repair"][data-id="L1"]');
    ok('another button while the picker is open writes nothing', h.fs.writes.length === 0, JSON.stringify(h.fs.writes));
    await h.answerPicker(null);
    ok('cancel: nothing written', h.fs.writes.length === 0);
    await h.tap('[data-cu="work-cat"][data-key="roof_repair"][data-id="L1"]');
    ok('…and the card works again after cancel', h.leadWrites().length === 1 && h.leadWrites()[0].data.workCategory === 'roof_repair', JSON.stringify(h.fs.writes));
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true, lostDeferred: true });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    await h.answerPicker(PRICE);
    ok('a double tap then a pick: one stage move, one log entry', h.leadWrites().filter((w) => w.op === 'tx-update').length === 1 && h.log().length === 1, JSON.stringify(h.fs.writes.map((w) => w.op + ' ' + w.path)));
  }
  {
    const h = await open({ leads: [closedJob('L1', { reviewRequested: undefined })], roles: true, lostDeferred: true });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    await h.failPicker(new Error('picker broke'));
    ok('the picker failing: nothing written, an error toast', h.fs.writes.length === 0 && h.lastToast() && h.lastToast().type === 'error', JSON.stringify(h.toasts));
    await h.tap('[data-cu="review-asked"][data-id="L1"]');
    ok('…and the card works again', h.leadWrites().length === 1 && h.leadWrites()[0].data.reviewRequested === true, JSON.stringify(h.fs.writes));
  }

  // ── 16. stage-write.js: the lost move's snapshot and undoLostMove ─────
  T.section('16. stage-write.js: commitStageChange\'s lost snapshot and undoLostMove, called directly');
  {
    const h = await open({ leads: [closedJob('L1'), closedJob('L2')], roles: true, hooks: true });
    const sw = h.ctx.__stageWrite;
    const r = await sw.commitStageChange('L1', 'lost', 'closed', { isLostMove: true, lostFields: PRICE.fields });
    const u = r.lostUndo || {};
    ok('a lost move returns lostUndo: every field it set but updatedAt and stageHistory, with their old values', JSON.stringify(u.keys) === JSON.stringify(['stage', 'stageRole', 'stageStartedAt', 'closedAt', 'lostReason', 'lostReasonKey', 'lostReasonNote'])
      && JSON.stringify(u.prev) === JSON.stringify({ stage: 'closed', stageRole: 'won', stageStartedAt: NOW - 200 * DAY, closedAt: NOW - 300 * DAY }) && u.token === r.historyEvent.timestamp, JSON.stringify(u));
    const r2 = await sw.commitStageChange('L2', 'final_payment', 'closed', {});
    ok('any other move returns no lostUndo (the result other callers read is unchanged)', r2 && !('lostUndo' in r2) && sortedKeys(r2) === 'enteredWon,historyEvent', JSON.stringify(r2));
    const stale = Object.assign({}, u, { token: '2026-01-01T00:00:00.000Z' });
    let err = null; h.reset();
    try { await sw.undoLostMove('L1', stale); } catch (e) { err = e && e.message; }
    ok('undoLostMove with a token that is not the last history entry: UNDO_STALE, nothing written', err === 'UNDO_STALE' && h.fs.writes.length === 0, String(err));
    err = null;
    try { await sw.undoLostMove('L1', { keys: u.keys, prev: {}, token: u.token }); } catch (e) { err = e && e.message; }
    ok('…with no earlier stage in the snapshot: UNDO_UNAVAILABLE, nothing written', err === 'UNDO_UNAVAILABLE' && h.fs.writes.length === 0, String(err));
    const rt = h.ctx.runTransaction; h.ctx.runTransaction = undefined; err = null;
    try { await sw.undoLostMove('L1', u); } catch (e) { err = e && e.message; }
    h.ctx.runTransaction = rt;
    ok('…on a page with no transactions: UNDO_UNAVAILABLE, nothing written (no unguarded restore)', err === 'UNDO_UNAVAILABLE' && h.fs.writes.length === 0, String(err));
    const out = await sw.undoLostMove('L1', u);
    ok('the real restore: one set of the whole document, the lost fields named as removed', h.fs.writes.length === 1 && h.fs.writes[0].op === 'tx-set'
      && JSON.stringify(out.removed) === JSON.stringify(['lostReason', 'lostReasonKey', 'lostReasonNote']) && out.stage === 'closed', JSON.stringify(out));
    err = null;
    try { await sw.undoLostMove('L1', u); } catch (e) { err = e && e.message; }
    ok('…and a second restore with the same snapshot is refused (UNDO_STALE)', err === 'UNDO_STALE', String(err));
    ok('…with no stage-change hook called by either restore', h.hooks.drip.calls.length === 2 && h.hooks.checklist.calls.length === 2 && h.hooks.beforeAfter.calls.length === 0,
      JSON.stringify({ drip: h.hooks.drip.calls, checklist: h.hooks.checklist.calls }));
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true });
    const rt = h.ctx.runTransaction; h.ctx.runTransaction = undefined;
    const r = await h.ctx.__stageWrite.commitStageChange('L1', 'lost', 'closed', { isLostMove: true, lostFields: PRICE.fields });
    h.ctx.runTransaction = rt;
    ok('the no-transaction fallback lost move returns no snapshot (it read nothing to restore from)', r && !('lostUndo' in r), JSON.stringify(r));
  }

  // ── 17. Change orders: the money, the card after it, and Undo ─────────
  T.section('17. Change orders: cents and the new total, the card after it, refusals, and Undo of each');
  {
    const h = await open({ leads: [wonLead('L1')] });
    ok('before: the card says $9,800 booked and lists no change order', h.text('.cu-booked') === '$9,800 booked projected' && !h.$('.cu-list'), h.text('.cu-booked'));
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250.55');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('$250.55 is stored as 25055 cents, and the job value becomes $10,050.55', w.length === 1 && w[0].data.changeOrders[0].cents === 25055 && w[0].data.jobValue === 10050.55 && w[0].data.originalJobValue === 9800, JSON.stringify(w));
    ok('…the saved lead has the same three fields', h.fs.docs['leads/L1'].jobValue === 10050.55 && h.fs.docs['leads/L1'].changeOrders.length === 1 && h.fs.docs['leads/L1'].originalJobValue === 9800);
    ok('…the card re-renders with the new booked total (the app rounds $10k and up)', h.text('.cu-booked') === '$10k booked projected', h.text('.cu-booked'));
    ok('…and the change-order line and its total', h.text('.cu-list li') === 'Extra vent — $251 Mark approved in writing' && /Change orders — \$251 added/.test(h.text('.cu-card')), h.text('.cu-list li'));
    ok('…the log can put back all three fields', JSON.stringify(h.lastLog().undo) === '{"changeOrders":null,"originalJobValue":null,"jobValue":9800}', JSON.stringify(h.lastLog()));

    h.reset();
    h.type('[data-cu="co-label"]', 'Less gutter guard'); h.type('[data-cu="co-amt"]', '-100');
    await h.tap('[data-cu="add-co"]');
    const c = h.leadWrites();
    ok('a $100 credit stacks on top: two lines, job value $9,950.55, the sold price still $9,800',
      c.length === 1 && c[0].data.changeOrders.length === 2 && c[0].data.changeOrders[1].cents === -10000 && c[0].data.jobValue === 9950.55 && c[0].data.originalJobValue === 9800, JSON.stringify(c));
    ok('…the card lists both and the net', h.$$('.cu-list li').length === 2 && /Change orders — \$151 added/.test(h.text('.cu-card')) && h.text('.cu-booked') === '$9,951 booked projected', h.text('.cu-card'));

    h.reset();
    h.type('[data-cu="co-label"]', 'Big credit'); h.type('[data-cu="co-amt"]', '-10000');
    await h.tap('[data-cu="add-co"]');
    ok('a credit bigger than the job writes nothing: "That credit is bigger than the job price"', h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'That credit is bigger than the job price', type: 'error' }), JSON.stringify(h.toasts));
    ok('…and the job keeps $9,950.55 and two lines', h.lead('L1').jobValue === 9950.55 && h.lead('L1').changeOrders.length === 2 && h.log().length === 2);

    h.reset();
    await h.tap('[data-cu="undo"]');
    const u1 = h.leadWrites();
    ok('Undo of the credit puts back one line, $10,050.55 and the sold price', u1.length === 1 && u1[0].data.changeOrders.length === 1 && u1[0].data.changeOrders[0].label === 'Extra vent'
      && u1[0].data.jobValue === 10050.55 && u1[0].data.originalJobValue === 9800 && u1[0].data.updatedAt === h.TS, JSON.stringify(u1));
    ok('…the card shows one line again', h.$$('.cu-list li').length === 1 && h.text('.cu-booked') === '$10k booked projected', h.text('.cu-card'));
    h.reset();
    await h.tap('[data-cu="undo"]');
    const u2 = h.leadWrites();
    ok('Undo of the first puts the job back to $9,800 with no list and no sold-price field', u2.length === 1 && u2[0].data.changeOrders === null && u2[0].data.originalJobValue === null && u2[0].data.jobValue === 9800, JSON.stringify(u2));
    ok('…the saved lead and the card agree', h.fs.docs['leads/L1'].jobValue === 9800 && h.fs.docs['leads/L1'].changeOrders === null && !h.$('.cu-list') && h.text('.cu-booked') === '$9,800 booked projected', h.text('.cu-booked'));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    for (const [lab, amt, why] of [['', '250', 'no description'], ['Extra vent', '', 'no amount'], ['Extra vent', '0', 'a zero amount'], ['Extra vent', 'abc', 'letters']]) {
      h.reset();
      h.type('[data-cu="co-label"]', lab); h.type('[data-cu="co-amt"]', amt);
      await h.tap('[data-cu="add-co"]');
      ok('refused, nothing written: ' + why, h.leadWrites().length === 0 && h.lastToast() && h.lastToast().type === 'error' && h.lead('L1').jobValue === 9800 && h.log().length === 0, JSON.stringify(h.toasts));
    }
  }

  // ── 18. A job price saved as display text (review finding H4) ────────
  T.section('18. A change order never replaces the sold price with 0, NaN or a guess');
  {
    // Older leads carry jobValue as display text. Plain money text is read exactly; anything else is refused.
    const read = [['$12,500.00', 12750, 12500], ['12,500', 12750, 12500], ['$ 12500.5', 12750.5, 12500.5], ['0', 250, 0]];
    for (const [jv, total, orig] of read) {
      const h = await open({ leads: [wonLead('L1', { jobValue: jv })] });
      h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
      await h.tap('[data-cu="add-co"]');
      const w = h.leadWrites();
      ok('job price ' + JSON.stringify(jv) + ' + $250: job value ' + total + ', sold price ' + orig + ' kept', w.length === 1 && w[0].data.jobValue === total && w[0].data.originalJobValue === orig, JSON.stringify(w));
    }
    const refuse = ['12.500,00', 'about 12k', '$12,50', '1e4', '-$500', '$12,500 + tax', ''];
    for (const jv of refuse) {
      const h = await open({ leads: [wonLead('L1', { jobValue: jv })] });
      h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
      await h.tap('[data-cu="add-co"]');
      ok('job price ' + JSON.stringify(jv) + ': refused, nothing written, the price stays as it was',
        h.leadWrites().length === 0 && h.log().length === 0 && h.lead('L1').jobValue === jv && h.fs.docs['leads/L1'].jobValue === jv
        && h.lastToast() && h.lastToast().type === 'error' && /job price/i.test(h.lastToast().msg), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
    }
    const h = await open({ leads: [wonLead('L1', { jobValue: undefined })] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    ok('a job with no price: refused (the change order does not become the price)', h.leadWrites().length === 0 && h.lastToast() && /job price/i.test(h.lastToast().msg), JSON.stringify(h.toasts));
    const h2 = await open({ leads: [wonLead('L1', { jobValue: 10050, originalJobValue: 'nine thousand', changeOrders: [{ label: 'Extra vent', cents: 25000, at: 1 }] })] });
    h2.type('[data-cu="co-label"]', 'Fascia'); h2.type('[data-cu="co-amt"]', '50');
    await h2.tap('[data-cu="add-co"]');
    ok('a sold price on record that is not a plain number: refused, nothing written', h2.leadWrites().length === 0 && h2.lead('L1').originalJobValue === 'nine thousand', JSON.stringify(h2.fs.writes));
  }

  // ── 19. A job value edited elsewhere (review finding M2) ──────────────
  T.section('19. The next change order builds on the job value saved now, never on an old one');
  {
    const first = [{ label: 'Extra vent', cents: 25000, at: 1 }];
    // The owner raised the price to $11,000 on the job page after the first change order (this screen saw it).
    const h = await open({ leads: [wonLead('L1', { jobValue: 11000, originalJobValue: 9800, changeOrders: first })] });
    h.type('[data-cu="co-label"]', 'Fascia'); h.type('[data-cu="co-amt"]', '100');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('$11,000 edited on the job + $100: job value $11,100 (not $9,800 + the change orders)', w.length === 1 && w[0].data.jobValue === 11100, JSON.stringify(w));
    ok('…the sold price on record stays $9,800 and both lines are kept', w[0] && w[0].data.originalJobValue === 9800 && w[0].data.changeOrders.length === 2);
  }
  {
    // This screen loaded $10,050; since then the job page saved $11,000 (the screen's copy is old).
    const first = [{ label: 'Extra vent', cents: 25000, at: 1 }];
    const h = await open({ leads: [wonLead('L1', { jobValue: 10050, originalJobValue: 9800, changeOrders: first })] });
    h.fs.docs['leads/L1'].jobValue = 11000;
    h.type('[data-cu="co-label"]', 'Fascia'); h.type('[data-cu="co-amt"]', '100');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('an old copy on screen: the change order still builds on the saved $11,000 → $11,100', w.length === 1 && w[0].data.jobValue === 11100, JSON.stringify(w));
    ok('…the lead in memory follows', h.lead('L1').jobValue === 11100);
    h.reset();
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('…and Undo puts back the saved $11,000, not the old $10,050', u.length === 1 && u[0].data.jobValue === 11000 && u[0].data.changeOrders.length === 1, JSON.stringify(u));
  }
  {
    // A second change order was added on another phone since this screen loaded.
    const h = await open({ leads: [wonLead('L1', { jobValue: 10050, originalJobValue: 9800, changeOrders: [{ label: 'Extra vent', cents: 25000, at: 1 }] })] });
    h.fs.docs['leads/L1'].changeOrders = [{ label: 'Extra vent', cents: 25000, at: 1 }, { label: 'Drip edge', cents: 40000, at: 2 }];
    h.fs.docs['leads/L1'].jobValue = 10450;
    h.type('[data-cu="co-label"]', 'Fascia'); h.type('[data-cu="co-amt"]', '100');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('a change order added on another phone is kept: three lines, $10,550', w.length === 1 && w[0].data.changeOrders.map((c) => c.label).join() === 'Extra vent,Drip edge,Fascia' && w[0].data.jobValue === 10550, JSON.stringify(w));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    const gd = h.ctx.getDoc;
    h.ctx.getDoc = async (ref) => { if (String(ref.path).indexOf('leads/') === 0) { const e = new Error('offline'); e.code = 'unavailable'; throw e; } return gd(ref); };
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    h.ctx.getDoc = gd;
    ok('when the saved job cannot be read: nothing written, "Could not save: unavailable"', h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not save: unavailable', type: 'error' }), JSON.stringify(h.toasts));
  }

  // ── 20. Paid by never overwrites a job type (review finding M3) ───────
  T.section('20. "Paid by" is asked only when the job has no job type, and never overwrites one');
  for (const jt of ['warranty', 'service']) {
    const h = await open({ leads: [wonLead('L1', { jobType: jt })] });
    ok('a ' + jt + ' job is not asked "Paid by" (6 optional questions, not 7)', !h.$('[data-cu="paid-by"]') && h.text('details.cu-more summary') === 'More details (6)', h.text('details.cu-more summary'));
  }
  {
    const h = await open({ leads: [wonLead('L1', { jobType: '' })] });
    ok('an empty job type is still asked', !!h.$('[data-cu="paid-by"]'));
  }
  {
    // The card was drawn with no job type; since then the job was set to Warranty on the job page.
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].jobType = 'warranty';
    await h.tap('[data-cu="paid-by"][data-key="insurance"]');
    ok('an old card: tapping Insurance writes nothing over the saved Warranty', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].jobType === 'warranty' && h.log().length === 0, JSON.stringify(h.fs.writes));
    ok('…the job on screen now says warranty and the question is gone', h.lead('L1').jobType === 'warranty' && !h.$('[data-cu="paid-by"]'));
    ok('…and a plain message says so', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job already has a job type. Nothing changed.', type: 'info' }), JSON.stringify(h.toasts));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.lead('L1').jobType = 'service';
    h.fs.docs['leads/L1'].jobType = 'service';
    await h.tap('[data-cu="paid-by"][data-key="cash"]');
    ok('a job type already on the lead in memory is not overwritten either', h.leadWrites().length === 0 && h.lead('L1').jobType === 'service', JSON.stringify(h.fs.writes));
  }

  // ── 21. Lead sources Catch-up does not offer (review finding S1) ──────
  // PR #3424 widens the confirmed sources from nine keys to eighteen and adds confirmedSourceReferrer.
  // Catch-up offers its own nine; any other stored answer is the owner's and is left alone. On a tree
  // where the Lead Source Fixer has the wider list, every key Catch-up does not offer is checked.
  T.section('21. A source answered with a key Catch-up does not offer is kept: not asked, not overwritten, not cleared');
  {
    const offered = (h0) => h0.ctx.NBDCatchUpLogic.SOURCES.map((x) => x.key);
    const h0 = await open({ leads: [wonLead('L1')] });
    let lsfKeys = [];
    try { lsfKeys = require('../docs/pro/js/lead-source-fixer.js').SOURCE_KEYS || []; } catch (_) { lsfKeys = []; }
    const wider = lsfKeys.filter((k) => offered(h0).indexOf(k) === -1);
    const others = wider.length ? wider : ['angi_homeadvisor', 'nextdoor', 'yard_sign'];
    const OLD_AT = { seconds: 1700000000, nanoseconds: 0 };
    for (const key of others) {
      const saved = { confirmedSource: key, confirmedSourceNote: 'from the fixer', confirmedSourceBy: 'u-old-rep', confirmedSourceAt: OLD_AT };
      const h = await open({ leads: [wonLead('L1', saved)] });
      ok('"' + key + '" counts as answered: no source question (6 optional questions)', !h.$('[data-cu="source"]') && h.text('details.cu-more summary') === 'More details (6)', h.text('details.cu-more summary'));
      await h.tap('[data-cu="work-cat"][data-key="siding"]');
      await h.tap('[data-cu="undo"]');
      ok('…another answer and its Undo never write a source field, and the saved answer is exact',
        h.leadWrites().length === 2 && h.leadWrites().every((w) => !Object.keys(w.data).some((k) => k.indexOf('confirmedSource') === 0))
        && h.fs.docs['leads/L1'].confirmedSource === key && h.fs.docs['leads/L1'].confirmedSourceNote === 'from the fixer'
        && h.fs.docs['leads/L1'].confirmedSourceBy === 'u-old-rep' && JSON.stringify(h.fs.docs['leads/L1'].confirmedSourceAt) === JSON.stringify(OLD_AT), JSON.stringify(h.fs.writes));
    }
  }
  {
    const h = await open({ leads: [wonLead('L1', { confirmedSource: 'referral', confirmedSourceReferrer: 'Pat Neighbor' })] });
    ok('a referral with the name of who referred it is not asked again', !h.$('[data-cu="source"]'));
  }
  {
    // The card was drawn with no source; since then the owner answered "nextdoor" in the Lead Source Fixer.
    const h = await open({ leads: [wonLead('L1')] });
    Object.assign(h.fs.docs['leads/L1'], { confirmedSource: 'nextdoor', confirmedSourceNote: 'flyer', confirmedSourceBy: UID, confirmedSourceAt: { seconds: 1 } });
    await h.tap('[data-cu="source"][data-key="google"]');
    ok('an old card: tapping Google writes nothing over the saved "nextdoor"', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].confirmedSource === 'nextdoor' && h.log().length === 0, JSON.stringify(h.fs.writes));
    ok('…the job on screen now has that answer and the question is gone', h.lead('L1').confirmedSource === 'nextdoor' && !h.$('[data-cu="source"]'));
    ok('…and a plain message says so', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job already has a source. Nothing changed.', type: 'info' }), JSON.stringify(h.toasts));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="source"][data-key="google"]');
    ok('the Undo entry records the answer it wrote', h.lastLog() && h.lastLog().kind === 'source' && h.lastLog().key === 'google' && h.lastLog().prev === null, JSON.stringify(h.lastLog()));
    // Then, in the Lead Source Fixer, the owner changed it to "nextdoor".
    Object.assign(h.fs.docs['leads/L1'], { confirmedSource: 'nextdoor', confirmedSourceNote: null, confirmedSourceBy: UID, confirmedSourceAt: { seconds: 2 } });
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('Undo after the answer was changed elsewhere writes nothing', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].confirmedSource === 'nextdoor', JSON.stringify(h.fs.writes));
    ok('…leaves the Undo list, and says why', h.log().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Can\'t undo "Source google — Dana Sample-L1": the source was changed since. Removed from the Undo list.', type: 'error' }), JSON.stringify(h.toasts));
    ok('…and the job on screen shows the saved answer', h.lead('L1').confirmedSource === 'nextdoor');
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="source"][data-key="referral"]');
    // Then the owner added who referred it (same answer, plus the name).
    Object.assign(h.fs.docs['leads/L1'], { confirmedSourceReferrer: 'Pat Neighbor', confirmedSourceAt: { seconds: 3 } });
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('Undo after a referrer name was added elsewhere writes nothing, and the name stays', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].confirmedSourceReferrer === 'Pat Neighbor' && h.fs.docs['leads/L1'].confirmedSource === 'referral', JSON.stringify(h.fs.writes));
  }
  {
    // An Undo entry from before the entry recorded its answer: it still restores the earlier key exactly.
    const entry = { kind: 'source', leadId: 'L1', prev: 'angi_homeadvisor', label: 'Source google — Dana Sample-L1', at: NOW - DAY, by: UID };
    const h = await open({ leads: [wonLead('L1', { confirmedSource: 'google' })], progress: { doneJobs: {}, log: [entry] } });
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('Undo restores "angi_homeadvisor" exactly, with a fresh stamp', u.length === 1 && u[0].data.confirmedSource === 'angi_homeadvisor' && u[0].data.confirmedSourceBy === UID && u[0].data.confirmedSourceAt === h.TS, JSON.stringify(u));
  }

  // ── 22. Undo never wipes what was saved elsewhere after it (2026-12-10 fixer) ──
  T.section('22. Undo of a change order or a source answer leaves a later edit made elsewhere alone');
  {
    // (a) A $250 change order, then the price is edited to $12,000 on the job page.
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    h.fs.docs['leads/L1'].jobValue = 12000;
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('change order Undo after the price was edited elsewhere: nothing written, the $12,000 stays', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].jobValue === 12000 && h.fs.docs['leads/L1'].changeOrders.length === 1, JSON.stringify(h.fs.writes));
    ok('…leaves the Undo list (also in the saved progress doc) and says why in plain words', h.log().length === 0 && h.progressDoc().log.length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Can\'t undo "Change order Extra vent — Dana Sample-L1": the job price or its change orders were changed since. Removed from the Undo list.', type: 'error' }), JSON.stringify(h.toasts));
    ok('…and the job on screen shows the saved $12,000', h.lead('L1').jobValue === 12000);
  }
  {
    // (b) After the same change order, another phone adds a $400 change order.
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    const d = h.fs.docs['leads/L1'];
    d.changeOrders = d.changeOrders.concat([{ label: 'Drip edge', cents: 40000, at: NOW + 60000 }]);
    d.jobValue = 10450;
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('change order Undo after another one was added elsewhere: nothing written, both lines and $10,450 stay', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].changeOrders.length === 2 && h.fs.docs['leads/L1'].jobValue === 10450, JSON.stringify(h.fs.writes));
    ok('…and it leaves the Undo list', h.log().length === 0 && h.lastToast() && h.lastToast().type === 'error');
  }
  {
    // (c) Nothing changed since: the Undo still runs (re-read first, then the exact restore).
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    h.reset();
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('change order Undo with nothing changed since: one write back to $9,800', u.length === 1 && u[0].data.jobValue === 9800 && u[0].data.changeOrders === null && u[0].data.originalJobValue === null, JSON.stringify(u));
  }
  {
    // (d) Source answered here, then a note is added elsewhere (same answer).
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="source"][data-key="google"]');
    Object.assign(h.fs.docs['leads/L1'], { confirmedSourceNote: 'saw the truck on Main St', confirmedSourceAt: { seconds: 5 } });
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('source Undo after a note was added elsewhere: nothing written, the note and answer stay', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].confirmedSourceNote === 'saw the truck on Main St' && h.fs.docs['leads/L1'].confirmedSource === 'google', JSON.stringify(h.fs.writes));
    ok('…leaves the Undo list (also in the saved progress doc) and says why', h.log().length === 0 && h.progressDoc().log.length === 0 && h.lastToast() && h.lastToast().msg === 'Can\'t undo "Source google — Dana Sample-L1": the source was changed since. Removed from the Undo list.', JSON.stringify(h.toasts));
  }
  {
    // (e) Source answered here, then a teammate re-confirmed the same answer elsewhere.
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="source"][data-key="referral"]');
    Object.assign(h.fs.docs['leads/L1'], { confirmedSourceBy: 'u-rep2', confirmedSourceAt: { seconds: 6 } });
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('source Undo after a teammate re-confirmed it: nothing written, their answer stays', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].confirmedSource === 'referral' && h.fs.docs['leads/L1'].confirmedSourceBy === 'u-rep2', JSON.stringify(h.fs.writes));
  }
  {
    // (f) An entry a teammate logged (by u-rep2), undone by the owner: the write is stamped by the owner.
    const entry = { kind: 'source', leadId: 'L1', key: 'google', prev: null, label: 'Source google — Dana Sample-L1', at: NOW - DAY, by: 'u-rep2' };
    const h = await open({ leads: [wonLead('L1', { confirmedSource: 'google', confirmedSourceNote: null, confirmedSourceBy: 'u-rep2', confirmedSourceAt: { seconds: 1 } })], progress: { doneJobs: {}, log: [entry] } });
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('source Undo of a teammate\'s entry: By is the signed-in owner, At the server time', u.length === 1 && u[0].data.confirmedSource === null && u[0].data.confirmedSourceBy === UID && u[0].data.confirmedSourceAt === h.TS, JSON.stringify(u));
  }

  // ── 23. Edges a mutation run showed were unchecked (2026-12-10 fixer) ──
  T.section('23. Every Paid by key, money edges, one-day installs, escaping, answered questions, read-only taps');
  for (const k of ['cash', 'finance']) {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="paid-by"][data-key="' + k + '"]');
    const w = h.leadWrites();
    ok('Paid by ' + k + ' writes jobType "' + k + '"', w.length === 1 && w[0].data.jobType === k && h.fs.docs['leads/L1'].jobType === k, JSON.stringify(w));
    ok('…the lead in memory says ' + k + ', and Undo can put back null', h.lead('L1').jobType === k && JSON.stringify(h.lastLog().undo) === '{"jobType":null}', JSON.stringify(h.lastLog()));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', 'Ridge cap'); h.type('[data-cu="co-amt"]', '19.99');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('$19.99 is stored as 1999 cents (rounded, not cut), job value $9,819.99', w.length === 1 && w[0].data.changeOrders[0].cents === 1999 && w[0].data.jobValue === 9819.99, JSON.stringify(w));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', 'Big credit'); h.type('[data-cu="co-amt"]', '-9800.01');
    await h.tap('[data-cu="add-co"]');
    ok('a credit one cent bigger than a $9,800 job: nothing written, "That credit is bigger than the job price"', h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'That credit is bigger than the job price', type: 'error' }), JSON.stringify(h.toasts));
    h.reset();
    h.type('[data-cu="co-label"]', 'Full credit'); h.type('[data-cu="co-amt"]', '-9800');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('…a credit equal to the job price is taken: job value $0', w.length === 1 && w[0].data.jobValue === 0 && w[0].data.changeOrders[0].cents === -980000, JSON.stringify(w));
    ok('…and the heading shows the net as a minus, not as money added', h.text('.cu-card').indexOf('Change orders — -$9,800 added') !== -1 || h.text('.cu-card').indexOf('Change orders — −$9,800 added') !== -1, h.text('.cu-card'));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', '   '); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    ok('a change order labelled only with spaces: nothing written, "Say what changed"', h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Say what changed', type: 'error' }), JSON.stringify(h.toasts));
  }
  {
    const PRICE_MSG = { msg: 'The job price isn\'t a plain number. Fix it on the job first.', type: 'error' };
    for (const [jv, why] of [['-$500', 'text with a minus'], [-500, 'a negative number']]) {
      const h = await open({ leads: [wonLead('L1', { jobValue: jv })] });
      h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '1000');
      await h.tap('[data-cu="add-co"]');
      ok('job price as ' + why + ' + $1,000: nothing written, the plain-number message', h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify(PRICE_MSG), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
    }
    const h = await open({ leads: [wonLead('L1', { jobValue: undefined })] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    ok('a job with no price: "Add the job price first. Open the job to set it."', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Add the job price first. Open the job to set it.', type: 'error' }), JSON.stringify(h.toasts));
    const z = await open({ leads: [wonLead('L1', { jobValue: 0 })] });
    z.type('[data-cu="co-label"]', 'Extra vent'); z.type('[data-cu="co-amt"]', '250');
    await z.tap('[data-cu="add-co"]');
    ok('a job priced at the number 0 + $250: job value 250', z.leadWrites().length === 1 && z.leadWrites()[0].data.jobValue === 250 && z.leadWrites()[0].data.originalJobValue === 0, JSON.stringify(z.fs.writes));
  }
  {
    const h = await open({ leads: [wonLead('L1', { jobValue: 10050, originalJobValue: 9800, changeOrders: [{ label: 'Extra vent', cents: 25000, at: 1 }, { label: 'Broken', cents: 'abc', at: 2 }] })] });
    ok('a stored change order with no number in it is left out of the card: one line, $250 added', h.$$('.cu-list li').length === 1 && h.text('.cu-card').indexOf('Change orders — $250 added') !== -1, h.text('.cu-card'));
    h.type('[data-cu="co-label"]', 'Fascia'); h.type('[data-cu="co-amt"]', '100');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('…and from the next total: $10,050 + $100 = $10,150', w.length === 1 && w[0].data.jobValue === 10150, JSON.stringify(w));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-11-03');
    await h.tap('[data-cu="save-inst"]');
    const w = h.leadWrites();
    ok('a one-day install (start = finish) is saved with both dates', w.length === 1 && w[0].data.installStartedOn === '2026-11-03' && w[0].data.installFinishedOn === '2026-11-03' && h.lastToast().msg === 'Saved ✓', JSON.stringify(h.toasts) + JSON.stringify(w));
    h.reset();
    const h2 = await open({ leads: [wonLead('L1')] });
    h2.type('[data-cu="inst-start"]', '2026-1-3'); h2.type('[data-cu="inst-finish"]', '2026-11-10');
    await h2.tap('[data-cu="save-inst"]');
    ok('a start date that is not a whole date: nothing written', h2.leadWrites().length === 0, JSON.stringify(h2.fs.writes));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    for (const r of ['0', '6']) {
      h.reset();
      h.$('[data-cu="review-got"][data-rating="5"]').setAttribute('data-rating', r);
      await h.tap('[data-cu="review-got"][data-rating="' + r + '"]');
      ok('a review rating of ' + r + ' writes nothing', h.leadWrites().length === 0, JSON.stringify(h.fs.writes));
      h.$('[data-cu="review-got"][data-rating="' + r + '"]').setAttribute('data-rating', '5');
    }
  }
  {
    const a = await open({ leads: [wonLead('L1', { reviewRequestedAt: NOW - DAY })] });
    ok('a job whose review request went out through the app is not asked "Review asked?" (6 left)', !a.$('[data-cu="review-asked"]') && a.text('details.cu-more summary') === 'More details (6)', a.text('details.cu-more summary'));
    const b = await open({ leads: [wonLead('L1', { reviewRating: 4 })] });
    ok('a job with a 4-star rating is not asked "Review received?" (6 left)', !b.$('[data-cu="review-got"]') && b.text('details.cu-more summary') === 'More details (6)', b.text('details.cu-more summary'));
    const c = await open({ leads: [wonLead('L1', { confirmedSource: '  ', jobType: '  ' })] });
    ok('a source or job type of only spaces counts as not answered: both are still asked', !!c.$('[data-cu="source"]') && !!c.$('[data-cu="paid-by"]') && c.text('details.cu-more summary') === 'More details (7)', c.text('details.cu-more summary'));
  }
  {
    const g = await open({ leads: [wonLead('L1', { workCategory: 'gutters' })] });
    ok('a gutters job is not asked for a package', !g.$('[data-cu="tier"]'));
    const r = await open({ leads: [wonLead('L1', { workCategory: 'roof_replacement' })] });
    ok('…a roof replacement is', !!r.$('[data-cu="tier"]'));
  }
  {
    const h = await open({ leads: [wonLead('L1')], teamNames: { 'u-t3': 'Tess Team' } });
    ok('Sold by also offers the teammates the team list loaded', !!h.$('[data-cu="sold-by"][data-uid="u-t3"]') && h.text('[data-cu="sold-by"][data-uid="u-t3"]') === 'Tess Team');
  }
  {
    const h = await open({ leads: [wonLead('L1', { confirmedSource: null, confirmedSourceBy: 'u-rep2', confirmedSourceAt: { seconds: 1 } })] });
    await h.tap('[data-cu="source"][data-key="door_knock"]');
    const w = h.leadWrites();
    ok('a source written over an old empty answer is stamped by the signed-in uid at the server time', w.length === 1 && w[0].data.confirmedSourceBy === UID && w[0].data.confirmedSourceAt === h.TS, JSON.stringify(w));
  }
  {
    const h = await open({ leads: [wonLead('L1', { confirmedSourceNote: 'stale note on screen' })] });
    delete h.fs.docs['leads/L1'].confirmedSourceNote;
    await h.tap('[data-cu="source"][data-key="door_knock"]');
    ok('a field removed from the saved job since the screen loaded is removed on screen too', h.lead('L1').confirmedSourceNote === undefined, JSON.stringify(h.lead('L1')));
  }
  {
    // Text from people and old data reaches the page escaped.
    const lead = wonLead('L1', { firstName: '<i>Bo</i>', installStartedOn: 'x" data-evil="1', changeOrders: [{ label: '<i>vent</i>', cents: 100, at: 1 }], jobValue: 9801, originalJobValue: 9800 });
    const h = await open({ leads: [lead, wonLead('L2" data-evil="2')], repNames: { 'u-rep2': '<i>Sam</i>' } });
    ok('a name, a change-order label and a teammate name with tags make no element', !h.$('i'), h.$('i') && h.$('i').textContent);
    ok('…a value with a quote makes no attribute', !h.$('[data-evil]'));
    ok('…the text shows the tags as typed', h.text('.cu-name') === '<i>Bo</i> Sample-L1' && h.text('.cu-list li').indexOf('<i>vent</i>') === 0 && h.text('[data-cu="sold-by"][data-uid="u-rep2"]') === '<i>Sam</i>', h.text('.cu-card'));
    await h.tap('[data-cu="review-asked"][data-id="L1"]');
    ok('…and the Undo bar, which carries the name, makes no element either', !h.$('i') && h.text('.cu-undo-t') === 'Last: Review asked — <i>Bo</i> Sample-L1', h.text('.cu-undo-t'));
  }
  {
    // A lead id with a quote in it (the second card) is escaped into data-id.
    const h = await open({ leads: [wonLead('L2" data-evil="2')] });
    ok('a lead id with a quote stays inside data-id', !h.$('[data-evil]') && !!h.$('[data-cu-card="job"]') && h.$('[data-cu-card="job"]').getAttribute('data-id') === 'L2" data-evil="2', h.$('[data-cu-card="job"]') && h.$('[data-cu-card="job"]').getAttribute('data-id'));
  }
  {
    // Not a win: cancel shows nothing; the job type reaches the stage hooks; another error is named.
    const c = await open({ leads: [closedJob('L1')], roles: true, lostChoice: null });
    await c.tap('[data-cu="not-win"][data-id="L1"]');
    ok('cancelling the lost-reason picker shows no message at all', c.toasts.length === 0 && c.prompt.calls.length === 1, JSON.stringify(c.toasts));
    const h = await open({ leads: [closedJob('L1', { jobType: 'insurance' })], roles: true, hooks: true, lostChoice: PRICE });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    ok('the job type reaches the stage-change checklist hook', JSON.stringify(h.hooks.checklist.calls) === JSON.stringify([['L1', 'closed', 'lost', 'insurance']]), JSON.stringify(h.hooks.checklist.calls));
    const f = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    f.fs.failNext = { code: 'permission-denied', message: 'permission-denied' };
    await f.tap('[data-cu="not-win"][data-id="L1"]');
    ok('a lost move refused by the server: "Could not move it: permission-denied", nothing logged', JSON.stringify(f.lastToast()) === JSON.stringify({ msg: 'Could not move it: permission-denied', type: 'error' }) && f.log().length === 0 && f.lead('L1').stage === 'closed', JSON.stringify(f.toasts));
  }
  {
    // The board's own stamps differ from the raw stage (an old stage name, its own role names).
    const h = await open({ leads: [closedJob('L1', { stage: 'Closed', _stageKey: 'closed', _stageRole: 'won_custom' })], lostChoice: PRICE });
    delete h.fs.docs['leads/L1']._stageKey; delete h.fs.docs['leads/L1']._stageRole;   // the board's stamps live in memory only
    h.ctx.stageRole = (k) => (k === 'lost' ? 'closed_lost' : ROLE_OF[k] || 'active');
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    const hist = h.fs.docs['leads/L1'].stageHistory;
    ok('Not a win moves from the raw saved stage ("Closed")', h.lastLog() && h.lastLog().from === 'Closed' && hist[hist.length - 1].from === 'Closed', JSON.stringify(hist[hist.length - 1]));
    ok('…and stamps the lost role the app names', h.lead('L1')._stageRole === 'closed_lost' && h.lead('L1').stageRole === 'closed_lost', JSON.stringify(h.lead('L1')));
    await h.tap('[data-cu="undo"]');
    ok('Undo puts back the exact board stamps held before (_stageKey "closed", _stageRole "won_custom")', h.lead('L1').stage === 'Closed' && h.lead('L1')._stageKey === 'closed' && h.lead('L1')._stageRole === 'won_custom', JSON.stringify(h.lead('L1')));
  }
  {
    // A stage change made without a history entry (or with a history entry that is not the lost one).
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    h.fs.docs['leads/L1'].stage = 'contract_signed';
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('Not a win Undo after the stage was changed with no history entry: nothing written, it stays contract_signed', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].stage === 'contract_signed' && h.log().length === 0, JSON.stringify(h.fs.writes));
    const h2 = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    await h2.tap('[data-cu="not-win"][data-id="L1"]');
    const hist = h2.fs.docs['leads/L1'].stageHistory;
    hist[hist.length - 1].to = 'closed';
    h2.reset();
    await h2.tap('[data-cu="undo"]');
    ok('…and when the last history entry has the token but not "to lost": nothing written', h2.leadWrites().length === 0 && h2.fs.docs['leads/L1'].stage === 'lost', JSON.stringify(h2.fs.writes));
    const entry = { kind: 'stage', leadId: 'L1', from: 'Install Complete', label: 'Not a win: Dana Sample-L1', mem: {}, snap: { keys: ['stage'], prev: { stage: 'Install Complete' }, token: 't' } };
    const h3 = await open({ leads: [closedJob('L1', { stage: 'lost' })], progress: { doneJobs: {}, log: [entry] } });
    await h3.tap('[data-cu="undo"]');
    ok('…an Undo back onto a finished stage written the old way ("Install Complete") is refused', h3.leadWrites().length === 0 && h3.lastToast() && h3.lastToast().msg.indexOf('Can\'t undo "Not a win: Dana Sample-L1" here.') === 0, JSON.stringify(h3.toasts));
  }
  {
    // A user who cannot write: no read of the saved job, and no picker.
    const h = await open({ leads: [wonLead('L1')], canWrite: false, lostChoice: PRICE });
    const gd = h.ctx.getDoc; let reads = 0;
    h.ctx.getDoc = async (ref) => { if (String(ref.path).indexOf('leads/') === 0) reads++; return gd(ref); };
    await h.tap('[data-cu="paid-by"][data-key="cash"]');
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    await h.tap('[data-cu="not-win"]');
    ok('a read-only user\'s Paid by and Change order taps read nothing', reads === 0, String(reads));
    ok('…and Not a win opens no picker', h.prompt.calls.length === 0 && h.fs.writes.length === 0);
  }

  {
    // A custom stage whose board column is a finished stage: the board's key decides.
    const h = await open({ leads: [wonLead('L1', { stage: 'Roof Done', _stageKey: 'install_complete', _stageRole: 'won' })] });
    ok('a custom stage the board files under Install Complete: no Not a win, the plain line instead', !h.$('[data-cu="not-win"]') && !!h.$('[data-cu-finished]'));
  }
  {
    // While the picker is open, the job reaches a finished stage (a live update), or the user loses write access.
    const h = await open({ leads: [closedJob('L1')], roles: true, lostDeferred: true });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    h.fs.docs['leads/L1'].stage = 'install_complete';
    Object.assign(h.lead('L1'), { stage: 'install_complete', _stageKey: 'install_complete', _stageRole: 'won' });
    await h.answerPicker(PRICE);
    ok('a job that reached Install Complete while the picker was open is not moved: no write, the plain line', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].stage === 'install_complete'
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job is finished. To mark it lost, open the job.', type: 'info' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
    const r = await open({ leads: [closedJob('L1')], roles: true, lostDeferred: true });
    await r.tap('[data-cu="not-win"][data-id="L1"]');
    r.ctx.NBDRole = { guard: () => false };
    await r.answerPicker(PRICE);
    ok('a user who lost write access while the picker was open moves nothing', r.leadWrites().length === 0 && r.fs.docs['leads/L1'].stage === 'closed' && r.log().length === 0, JSON.stringify(r.fs.writes));
  }
  {
    // An earlier change order was deleted elsewhere (price left alone): Undo must not bring it back.
    const h = await open({ leads: [wonLead('L1', { jobValue: 10050, originalJobValue: 9800, changeOrders: [{ label: 'Extra vent', cents: 25000, at: 1 }] })] });
    h.type('[data-cu="co-label"]', 'Fascia'); h.type('[data-cu="co-amt"]', '100');
    await h.tap('[data-cu="add-co"]');
    const d = h.fs.docs['leads/L1'];
    d.changeOrders = d.changeOrders.slice(1);
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('change order Undo after an earlier one was deleted elsewhere: nothing written, the deleted one stays gone', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].changeOrders.length === 1 && h.fs.docs['leads/L1'].changeOrders[0].label === 'Fascia', JSON.stringify(h.fs.writes));
  }

  // ── 24. Edges a second mutation run showed were unchecked (2026-12-10, round 1 fixer) ──
  T.section('24. Change-order Undo with the same count and total, the retry codes, install dates, escaping, edges');
  const CO_STALE = 'Can\'t undo "Change order Extra vent — Dana Sample-L1": the job price or its change orders were changed since. Removed from the Undo list.';
  {
    // Another phone swapped the change order for a different $250 one: same count, same job value.
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    h.fs.docs['leads/L1'].changeOrders = [{ label: 'Gutter guard', cents: 25000, at: NOW + 3600000 }];
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('change order Undo after it was swapped elsewhere for another $250 one: nothing written, Gutter guard stays', h.leadWrites().length === 0
      && h.fs.docs['leads/L1'].changeOrders.length === 1 && h.fs.docs['leads/L1'].changeOrders[0].label === 'Gutter guard' && h.fs.docs['leads/L1'].jobValue === 10050, JSON.stringify(h.fs.writes));
    ok('…leaves the Undo list (also in the saved progress doc) and says why', h.log().length === 0 && h.progressDoc().log.length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: CO_STALE, type: 'error' }), JSON.stringify(h.toasts));
  }
  {
    // The sold price was corrected on the job page after the change order; the job value was left alone.
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    h.fs.docs['leads/L1'].originalJobValue = 9750;
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('change order Undo after the sold price was corrected elsewhere: nothing written, $9,750 stays', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].originalJobValue === 9750, JSON.stringify(h.fs.writes));
    ok('…leaves the Undo list (also in the saved progress doc) and says why', h.log().length === 0 && h.progressDoc().log.length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: CO_STALE, type: 'error' }), JSON.stringify(h.toasts));
  }
  {
    // Real Firestore errors carry the code and a sentence; the retry rule reads the code.
    const RETRY = [['unavailable', 'Failed to get document because the client is offline.'], ['deadline-exceeded', 'Deadline expired before operation could complete.'],
      ['aborted', 'Transaction failed: too much contention on these documents.'], ['cancelled', 'The operation was cancelled.'], ['resource-exhausted', 'Quota exceeded.']];
    for (const [code, message] of RETRY) {
      const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
      await h.tap('[data-cu="not-win"][data-id="L1"]');
      h.reset();
      h.fs.failNext = { code, message };
      await h.tap('[data-cu="undo"]');
      ok('a Not a win Undo that fails with ' + code + ' (a real message): "… (' + code + '). Try again." and the entry stays',
        JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo "Not a win: Dana Sample-L1" (' + code + '). Try again.', type: 'error' }) && h.log().length === 1 && h.progressDoc().log.length === 1, JSON.stringify(h.toasts));
    }
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="inst-start"]', '2026-12-10');
    await h.tap('[data-cu="save-inst"]');
    const w = h.leadWrites();
    ok('an install that started today (no finish yet) is saved', w.length === 1 && sortedKeys(w[0].data) === 'installStartedOn,updatedAt' && w[0].data.installStartedOn === '2026-12-10'
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Saved ✓', type: 'success' }), JSON.stringify(h.toasts) + JSON.stringify(w));
    const f = await open({ leads: [wonLead('L1')] });
    f.type('[data-cu="inst-start"]', '2026-12-20');
    await f.tap('[data-cu="save-inst"]');
    ok('a start date in the future with no finish: nothing written, "Dates can\'t be in the future"', f.leadWrites().length === 0
      && JSON.stringify(f.lastToast()) === JSON.stringify({ msg: 'Dates can\'t be in the future', type: 'error' }), JSON.stringify(f.toasts));
    const g = await open({ leads: [wonLead('L1')] });
    g.type('[data-cu="inst-start"]', '2026-11-03'); g.type('[data-cu="inst-finish"]', '2026-11-3');
    await g.tap('[data-cu="save-inst"]');
    ok('a finish date that is not a whole date: nothing written', g.leadWrites().length === 0, JSON.stringify(g.fs.writes));
    const t = await open({ leads: [wonLead('L1')] });
    t.type('[data-cu="inst-start"]', '2026-11-03T09:00');
    await t.tap('[data-cu="save-inst"]');
    ok('a start date with a time after it: nothing written', t.leadWrites().length === 0, JSON.stringify(t.fs.writes));
    const s = await open({ leads: [wonLead('L1', { installStartedOn: '2026-11-03T09:00', installFinishedOn: '2026-11-04T17:00' })] });
    ok('install dates stored with a time after them are still asked', !!s.$('[data-cu="save-inst"]'));
  }
  {
    const h = await open({ leads: [wonLead('L1', { address: '<i>9 Elm</i>', installFinishedOn: 'x" data-evil="1' })] });
    ok('an address with tags on the won-job card makes no element and shows as typed', !h.$('.cu-card i') && h.text('.cu-addr') === '<i>9 Elm</i>', h.text('.cu-addr'));
    ok('…an install finish value with a quote makes no attribute', !h.$('[data-evil]'));
    const lost = { id: 'X1', firstName: 'Lee', lastName: 'Lost', address: '<i>4 Oak</i>', stage: 'lost', createdAt: NOW - 20 * DAY, closedAt: NOW - DAY };
    const l = await open({ leads: [lost] });
    await l.tap('[data-cu="tab"][data-tab="lost"]');
    ok('…and on the lost-reason card', !!l.$('[data-cu-card="lost"]') && !l.$('.cu-card i') && l.text('.cu-addr') === '<i>4 Oak</i>', l.text('.cu-card'));
  }
  {
    const h = await open({ leads: [wonLead('L1', { jobValue: 9700, originalJobValue: 9800, changeOrders: [{ label: 'Credit', cents: -10000, at: 1 }] })] });
    const li = (h.text('.cu-list li') || '').replace(' Mark approved in writing', '');
    ok('a credit change order is listed as a minus, not as money added', li === 'Credit — −$100' || li === 'Credit — -$100', li);
  }
  {
    const h = await open({ leads: [wonLead('L1', { workCategory: 'roofing' })] });
    const pkg = h.$$('.cu-chip').filter((c) => /Package/.test(c.textContent));
    ok('a kind of work outside the six (an old "roofing") still asks for the package', !!h.$('[data-cu="tier"]') && pkg.length === 1 && /cu-miss/.test(pkg[0].getAttribute('class')), pkg[0] && pkg[0].getAttribute('class'));
  }
  {
    // Change orders on file but no sold price (old or hand-edited data): the sold price is worked out, in whole cents.
    const h = await open({ leads: [wonLead('L1', { jobValue: 10050, changeOrders: [{ label: 'Extra vent', cents: 25000, at: 1 }] })] });
    h.type('[data-cu="co-label"]', 'Fascia'); h.type('[data-cu="co-amt"]', '100');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('no sold price on file: $10,050 less the $250 on file is kept as the sold price ($9,800), job value $10,150', w.length === 1 && w[0].data.originalJobValue === 9800 && w[0].data.jobValue === 10150, JSON.stringify(w));
    const r = await open({ leads: [wonLead('L1', { jobValue: 10050, changeOrders: [{ label: 'Extra vent', cents: 25000.4, at: 1 }] })] });
    r.type('[data-cu="co-label"]', 'Fascia'); r.type('[data-cu="co-amt"]', '100');
    await r.tap('[data-cu="add-co"]');
    ok('…a stored amount that is not whole cents is rounded first: sold price $9,800, not $9,799.996', r.leadWrites().length === 1 && r.leadWrites()[0].data.originalJobValue === 9800, JSON.stringify(r.fs.writes));
  }
  for (const [what, sel] of [['Paid by', '[data-cu="paid-by"][data-key="cash"]'], ['Source', '[data-cu="source"][data-key="door_knock"]']]) {
    const h = await open({ leads: [wonLead('L1')] });
    const gd = h.ctx.getDoc;
    h.ctx.getDoc = async (ref) => { if (String(ref.path).indexOf('leads/') === 0) { const e = new Error('Failed to get document because the client is offline.'); e.code = 'unavailable'; throw e; } return gd(ref); };
    await h.tap(sel);
    h.ctx.getDoc = gd;
    ok(what + ': when the saved job cannot be read, nothing is written and "Could not save: unavailable"', h.leadWrites().length === 0 && h.log().length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not save: unavailable', type: 'error' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
    const g = await open({ leads: [wonLead('L1')] });
    delete g.fs.docs['leads/L1'];
    await g.tap(sel);
    ok(what + ': a job deleted since the card was drawn is not written back (production answers permission-denied)', g.leadWrites().length === 0 && g.log().length === 0
      && JSON.stringify(g.lastToast()) === JSON.stringify({ msg: 'Could not save: permission-denied', type: 'error' }), JSON.stringify(g.toasts) + JSON.stringify(g.fs.writes));
    const a = await open({ leads: [wonLead('L1')], missingLeadsReadAsAbsent: true });
    delete a.fs.docs['leads/L1'];
    await a.tap(sel);
    ok(what + ': …and where the read says the job is not there, nothing is written either: "Could not save: not-found"', a.leadWrites().length === 0 && a.log().length === 0
      && JSON.stringify(a.lastToast()) === JSON.stringify({ msg: 'Could not save: not-found', type: 'error' }), JSON.stringify(a.toasts) + JSON.stringify(a.fs.writes));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    const sd = h.ctx.setDoc;
    h.ctx.setDoc = async (ref, data) => { h.ctx.setDoc = sd; const e = new Error('Failed to get document because the client is offline.'); e.code = 'unavailable'; throw e; };
    await h.tap('[data-cu="work-cat"][data-key="siding"]');
    ok('the answer is saved but the Undo log is not: the owner is told so', h.leadWrites().length === 1 && h.toasts.some((t) => t.msg === 'Saved — but the undo log could not be saved' && t.type === 'error'), JSON.stringify(h.toasts));
  }
  {
    // Not a win and its Undo where the old values were stored as null: the keys come back as null, not dropped.
    const h = await open({ leads: [closedJob('L1', { closedAt: null, lostReason: null })], roles: true, lostChoice: PRICE });
    const before = clone(h.fs.docs['leads/L1']);
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    await h.tap('[data-cu="undo"]');
    const after = h.fs.docs['leads/L1'];
    ok('Not a win then Undo on a job with closedAt and lostReason stored as null: the document is back exactly, nulls included',
      JSON.stringify(noUpdatedAt(after)) === JSON.stringify(before) && 'closedAt' in after && after.closedAt === null && 'lostReason' in after && after.lostReason === null, JSON.stringify(after));
  }
  {
    const h = await open({ leads: [wonLead('L1', { jobValue: '' })] });
    h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    ok('a job price saved as "" is "no price": "Add the job price first. Open the job to set it."', h.leadWrites().length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Add the job price first. Open the job to set it.', type: 'error' }), JSON.stringify(h.toasts));
  }
  {
    // Today's behaviour, which the owner has not decided on (see the session note): a job with only an old sold-by
    // name and no uid is still asked, and a tap replaces the name; Undo puts the old name back.
    const h = await open({ leads: [wonLead('L1', { soldByName: 'Old Rep' })] });
    ok('[owner to confirm] a job with only an old sold-by name (no uid) is still asked "Sold by"', !!h.$('[data-cu="sold-by"]'));
    await h.tap('[data-cu="sold-by"][data-uid="' + UID + '"]');
    await h.tap('[data-cu="undo"]');
    ok('[owner to confirm] …and Undo of that answer puts the old name back', h.fs.docs['leads/L1'].soldByName === 'Old Rep' && h.fs.docs['leads/L1'].soldByUid === null, JSON.stringify(h.fs.docs['leads/L1']));
  }
  {
    const h = await open({ leads: [wonLead('L1', { reviewRequested: 'yes', reviewReceived: 'yes' })] });
    ok('review answers stored as text, not true, are still asked (both questions)', !!h.$('[data-cu="review-asked"]') && !!h.$('[data-cu="review-got"]'));
  }
  {
    const long = 'Alexandria Montgomery-Fitzwilliam of the Northern Sales Team';
    const h = await open({ leads: [wonLead('L1')], repNames: { 'u-long': long, 'u-blank': '' } });
    ok('a teammate name over 40 characters is cut to 40 on its button', h.text('[data-cu="sold-by"][data-uid="u-long"]') === long.slice(0, 40), h.text('[data-cu="sold-by"][data-uid="u-long"]'));
    ok('…a teammate with no name gets no button', !h.$('[data-cu="sold-by"][data-uid="u-blank"]'));
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="co-label"]', '  ' + 'x'.repeat(81) + '  '); h.type('[data-cu="co-amt"]', '250');
    await h.tap('[data-cu="add-co"]');
    const w = h.leadWrites();
    ok('a change-order description over 80 characters is stored cut to 80', w.length === 1 && w[0].data.changeOrders[0].label === 'x'.repeat(80), JSON.stringify(w));
    const g = await open({ leads: [wonLead('L1')] });
    g.type('[data-cu="co-label"]', '  Extra vent  '); g.type('[data-cu="co-amt"]', '250');
    await g.tap('[data-cu="add-co"]');
    ok('…spaces around a description are left out of the Undo label', g.lastLog() && g.lastLog().label === 'Change order Extra vent — Dana Sample-L1', g.lastLog() && g.lastLog().label);
  }
  {
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    delete h.fs.docs['leads/L1'];
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('a Not a win Undo on a job deleted since: nothing written, the entry leaves the list, "the job is gone"', h.leadWrites().length === 0 && h.log().length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: GONE('Not a win: Dana Sample-L1'), type: 'error' }), JSON.stringify(h.toasts));
  }
  {
    const h = await open({ leads: [wonLead('L1', { stage: 'install-complete' })] });
    ok('a stage saved as "install-complete" (with a hyphen) is a finished stage: no Not a win', !!h.$('[data-cu-card="job"]') && !h.$('[data-cu="not-win"]') && !!h.$('[data-cu-finished]'));
  }
  {
    // A page with no transactions: the lost move still runs, and its Undo entry has no snapshot (no undefined in the log).
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    h.ctx.runTransaction = undefined;
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    const saved = h.progressDoc() && h.progressDoc().log[0];
    ok('Not a win with no transactions: the Undo entry is saved without a snapshot', h.fs.docs['leads/L1'].stage === 'lost' && !!saved && saved.kind === 'stage' && !('snap' in saved), JSON.stringify(saved));
    ok('…and the owner is not told the Undo log failed', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Moved to Lost ✓ (Undo is at the top)', type: 'success' }) && !h.toasts.some((t) => /undo log/.test(t.msg)), JSON.stringify(h.toasts));
  }

  // ── 25. The optional answers never overwrite or undo an edit made elsewhere (review, product bug) ──
  T.section('25. Kind of work and Sold by re-read the job first; Undo of an optional answer keeps a value changed elsewhere');
  {
    // The card was drawn with no kind of work; since then the job was set to Gutters elsewhere.
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].workCategory = 'gutters';
    await h.tap('[data-cu="work-cat"][data-key="siding"]');
    ok('an old card: tapping Siding writes nothing over the saved Gutters', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].workCategory === 'gutters' && h.log().length === 0, JSON.stringify(h.fs.writes));
    ok('…the job on screen now says gutters and the question is gone', h.lead('L1').workCategory === 'gutters' && !h.$('[data-cu="work-cat"]'));
    ok('…and a plain message says so', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job already has a kind of work. Nothing changed.', type: 'info' }), JSON.stringify(h.toasts));
  }
  {
    const h = await open({ leads: [wonLead('L1')], repNames: { 'u-rep2': 'Sam Rep' } });
    Object.assign(h.fs.docs['leads/L1'], { soldByUid: 'u-rep3', soldByName: 'Rae Rep' });
    await h.tap('[data-cu="sold-by"][data-uid="' + UID + '"]');
    ok('an old card: tapping Sold by Me writes nothing over a seller saved elsewhere', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].soldByUid === 'u-rep3' && h.fs.docs['leads/L1'].soldByName === 'Rae Rep' && h.log().length === 0, JSON.stringify(h.fs.writes));
    ok('…the job on screen has that seller and the question is gone', h.lead('L1').soldByUid === 'u-rep3' && !h.$('[data-cu="sold-by"]'));
    ok('…and a plain message says so', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job already says who sold it. Nothing changed.', type: 'info' }), JSON.stringify(h.toasts));
  }
  for (const [what, sel] of [['Kind of work', '[data-cu="work-cat"][data-key="siding"]'], ['Sold by', '[data-cu="sold-by"][data-uid="' + UID + '"]']]) {
    const h = await open({ leads: [wonLead('L1')] });
    const gd = h.ctx.getDoc;
    h.ctx.getDoc = async (ref) => { if (String(ref.path).indexOf('leads/') === 0) { const e = new Error('Failed to get document because the client is offline.'); e.code = 'unavailable'; throw e; } return gd(ref); };
    await h.tap(sel);
    h.ctx.getDoc = gd;
    ok(what + ': when the saved job cannot be read, nothing is written and "Could not save: unavailable"', h.leadWrites().length === 0 && h.log().length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not save: unavailable', type: 'error' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
  }
  {
    // Answer, then the same field is changed elsewhere, then Undo: the change made elsewhere stays.
    const cases = [
      ['Paid by', async (h) => h.tap('[data-cu="paid-by"][data-key="insurance"]'), { jobType: 'warranty' }, 'Paid by insurance'],
      ['Kind of work', async (h) => h.tap('[data-cu="work-cat"][data-key="siding"]'), { workCategory: 'gutters' }, 'Kind of work: siding'],
      ['Sold by', async (h) => h.tap('[data-cu="sold-by"][data-uid="' + UID + '"]'), { soldByUid: 'u-rep3', soldByName: 'Rae Rep' }, 'Sold by Me'],
      ['Sold by (name only changed)', async (h) => h.tap('[data-cu="sold-by"][data-uid="' + UID + '"]'), { soldByName: 'Pat O.' }, 'Sold by Me'],
      ['Install dates', async (h) => { h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-11-05'); return h.tap('[data-cu="save-inst"]'); }, { installFinishedOn: '2026-11-06' }, 'Install dates'],
      ['Review asked', async (h) => h.tap('[data-cu="review-asked"]'), { reviewRequested: false }, 'Review asked'],
      ['Review received', async (h) => h.tap('[data-cu="review-got"][data-rating="4"]'), { reviewRating: 5 }, 'Review received'],
    ];
    for (const [what, answer, elsewhere, label] of cases) {
      const h = await open({ leads: [wonLead('L1')] });
      await answer(h);
      ok(what + ': the answer was written and logged', h.leadWrites().length === 1 && h.log().length === 1, JSON.stringify(h.fs.writes));
      Object.assign(h.fs.docs['leads/L1'], elsewhere);
      const kept = clone(h.fs.docs['leads/L1']);
      h.reset();
      await h.tap('[data-cu="undo"]');
      ok(what + ': Undo after it was changed elsewhere writes nothing, and the saved job stays as it is', h.leadWrites().length === 0 && JSON.stringify(h.fs.docs['leads/L1']) === JSON.stringify(kept), JSON.stringify(h.fs.writes));
      ok(what + ': …leaves the Undo list (also in the saved progress doc) and says why', h.log().length === 0 && h.progressDoc().log.length === 0
        && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Can\'t undo "' + label + ' — Dana Sample-L1": it was changed on the job since. Removed from the Undo list.', type: 'error' }), JSON.stringify(h.toasts));
      ok(what + ': …and the job on screen shows the saved value', Object.keys(elsewhere).every((k) => h.lead('L1')[k] === elsewhere[k]), JSON.stringify(h.lead('L1')));
    }
  }
  {
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="paid-by"][data-key="cash"]');
    const gd = h.ctx.getDoc;
    h.ctx.getDoc = async (ref) => { if (String(ref.path).indexOf('leads/') === 0) { const e = new Error('Failed to get document because the client is offline.'); e.code = 'unavailable'; throw e; } return gd(ref); };
    h.reset();
    await h.tap('[data-cu="undo"]');
    h.ctx.getDoc = gd;
    ok('an optional-answer Undo that cannot read the job: nothing written, "Could not undo: unavailable", the entry stays', h.leadWrites().length === 0 && h.log().length === 1
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo: unavailable', type: 'error' }), JSON.stringify(h.toasts));
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('…a second tap with the job readable undoes it', h.leadWrites().length === 1 && h.leadWrites()[0].data.jobType === null && h.log().length === 0, JSON.stringify(h.fs.writes));
  }
  {
    // An entry saved before entries recorded what they wrote still undoes as before.
    const entry = { kind: 'lead', leadId: 'L1', undo: { workCategory: null }, label: 'Kind of work: siding — Dana Sample-L1', at: NOW - DAY, by: UID };
    const h = await open({ leads: [wonLead('L1', { workCategory: 'siding' })], progress: { doneJobs: {}, log: [entry] } });
    await h.tap('[data-cu="undo"]');
    ok('an older optional-answer entry (no record of what it wrote) still undoes', h.leadWrites().length === 1 && h.leadWrites()[0].data.workCategory === null && h.log().length === 0, JSON.stringify(h.fs.writes));
  }
  {
    // A source of only spaces counts as unanswered; Undo puts back "no answer" (null), never the spaces,
    // which the confirmedSourceShapeOk rule would refuse (the entry would then stick at the top of the list).
    const h = await open({ leads: [wonLead('L1', { confirmedSource: '  ' })] });
    await h.tap('[data-cu="source"][data-key="google"]');
    h.reset();
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('source Undo over an earlier answer of only spaces writes confirmedSource null', u.length === 1 && u[0].data.confirmedSource === null, JSON.stringify(u));
    ok('…the lead in memory has no source, and the question is back', h.lead('L1').confirmedSource === null && !!h.$('[data-cu="source"]') && h.log().length === 0, JSON.stringify(h.lead('L1')));
  }
  {
    // A Not a win Undo whose restore was saved but whose reply was lost (the signal dropped after the commit).
    const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
    const before = clone(h.fs.docs['leads/L1']);
    await h.tap('[data-cu="not-win"][data-id="L1"]');
    const rt = h.ctx.runTransaction;
    h.ctx.runTransaction = async (db, fn) => {
      h.ctx.runTransaction = rt;
      await rt(db, fn);
      const e = new Error('Failed to get document because the client is offline.'); e.code = 'unavailable'; throw e;
    };
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('the restore landed but its reply was lost: the job is back in Firestore, the owner is asked to try again', JSON.stringify(noUpdatedAt(h.fs.docs['leads/L1'])) === JSON.stringify(before)
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo "Not a win: Dana Sample-L1" (unavailable). Try again.', type: 'error' }) && h.log().length === 1, JSON.stringify(h.toasts));
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('…the second tap sees the job already put back: no write, "Undone", and the entry leaves the list', h.leadWrites().length === 0 && h.log().length === 0 && h.progressDoc().log.length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Undone: Not a win: Dana Sample-L1', type: 'success' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
    ok('…and the card is back in the won deck, the job on screen as it was', h.lead('L1').stage === 'closed' && h.lead('L1')._stageRole === 'won' && !h.lead('L1').lostReasonKey
      && h.lead('L1').closedAt === NOW - 300 * DAY && !!h.$('[data-cu-card="job"][data-id="L1"]'), JSON.stringify(h.lead('L1')));
  }
  {
    // Not the same thing as a lost reply: put back elsewhere. Each case differs from the snapshot in one way only.
    const elsewhere = [
      ['the stage start is new (a board move), the lost history entry taken off', (d, lostEv) => { Object.assign(d, { stage: 'closed', stageRole: 'won', closedAt: NOW - 300 * DAY, stageStartedAt: NOW + 60000 }); ['lostReason', 'lostReasonKey', 'lostReasonNote'].forEach((k) => delete d[k]); d.stageHistory = [HIST0]; }],
      ['every field as before, but the history still has the lost entry and a move back', (d, lostEv) => { Object.assign(d, { stage: 'closed', stageRole: 'won', closedAt: NOW - 300 * DAY, stageStartedAt: NOW - 200 * DAY }); ['lostReason', 'lostReasonKey', 'lostReasonNote'].forEach((k) => delete d[k]); d.stageHistory = [HIST0, lostEv, { from: 'lost', to: 'closed', timestamp: '2026-12-10T13:05:00.000Z' }]; }],
      ['every field as before and the lost entry taken off, but the lost reason still on the job', (d) => { Object.assign(d, { stage: 'closed', stageRole: 'won', closedAt: NOW - 300 * DAY, stageStartedAt: NOW - 200 * DAY }); d.stageHistory = [HIST0]; }],
    ];
    for (const [what, edit] of elsewhere) {
      const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
      await h.tap('[data-cu="not-win"][data-id="L1"]');
      const d = h.fs.docs['leads/L1'];
      edit(d, d.stageHistory[d.stageHistory.length - 1]);
      h.reset();
      await h.tap('[data-cu="undo"]');
      ok('a job put back elsewhere (' + what + ') is still "changed since": nothing written, the plain message', h.leadWrites().length === 0 && h.log().length === 0
        && h.lastToast() && h.lastToast().msg.indexOf('the job was changed since') !== -1 && h.lead('L1').stage === 'lost', JSON.stringify(h.toasts));
    }
  }

  // ── 26. Install dates and reviews re-read the job first; Undo edges (2026-12-10, round 2 fixer) ──
  T.section('26. Install dates and reviews never write over a value saved elsewhere; Undo of a job not loaded, or deleted');
  {
    // The card was drawn with no install dates; both were then saved by the same job's Catch-up card in another tab or on a second phone. The old card is filled in and saved.
    const h = await open({ leads: [wonLead('L1')] });
    Object.assign(h.fs.docs['leads/L1'], { installStartedOn: '2026-11-01', installFinishedOn: '2026-11-02' });
    h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('an old card: Save writes nothing over install dates saved elsewhere', h.leadWrites().length === 0 && h.log().length === 0
      && h.fs.docs['leads/L1'].installStartedOn === '2026-11-01' && h.fs.docs['leads/L1'].installFinishedOn === '2026-11-02', JSON.stringify(h.fs.writes));
    ok('…a plain message says so, and the job on screen has those dates and no question', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job already has install dates. Nothing changed.', type: 'info' })
      && h.lead('L1').installStartedOn === '2026-11-01' && h.lead('L1').installFinishedOn === '2026-11-02' && !h.$('[data-cu="save-inst"]'), JSON.stringify(h.toasts));
  }
  {
    // Only the start was saved elsewhere (2026-11-02); the old card still shows no start. The owner types both and saves.
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].installStartedOn = '2026-11-02';
    h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('an old card: Save writes nothing over a start date saved elsewhere since the card was drawn', h.leadWrites().length === 0 && h.log().length === 0
      && h.fs.docs['leads/L1'].installStartedOn === '2026-11-02' && h.fs.docs['leads/L1'].installFinishedOn === undefined, JSON.stringify(h.fs.writes));
    ok('…says so in plain words, and the card now shows the saved start', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'The install dates were changed on the job since. Nothing changed.', type: 'error' })
      && h.lead('L1').installStartedOn === '2026-11-02' && !!h.$('[data-cu="inst-start"]') && h.$('[data-cu="inst-start"]').value === '2026-11-02', JSON.stringify(h.toasts));
    h.reset();
    h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('…the redrawn card saves the finish next to that start', h.leadWrites().length === 1 && JSON.stringify(h.leadWrites()[0].data) === JSON.stringify({ installStartedOn: '2026-11-02', installFinishedOn: '2026-11-05', updatedAt: h.TS }), JSON.stringify(h.fs.writes));
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('…and its Undo puts back the start saved elsewhere, not null', h.leadWrites().length === 1 && h.fs.docs['leads/L1'].installStartedOn === '2026-11-02' && h.fs.docs['leads/L1'].installFinishedOn === null && h.log().length === 0, JSON.stringify(h.fs.writes));
  }
  {
    // The card showed a start (2026-11-01) and no finish; the owner corrects the start and adds the finish: that is allowed.
    const h = await open({ leads: [wonLead('L1', { installStartedOn: '2026-11-01' })] });
    h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('a start shown on the card can be changed by the owner', h.leadWrites().length === 1 && h.fs.docs['leads/L1'].installStartedOn === '2026-11-03' && h.fs.docs['leads/L1'].installFinishedOn === '2026-11-05', JSON.stringify(h.fs.writes));
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('…and Undo puts the shown start back', h.leadWrites().length === 1 && h.fs.docs['leads/L1'].installStartedOn === '2026-11-01' && h.fs.docs['leads/L1'].installFinishedOn === null, JSON.stringify(h.fs.writes));
  }
  {
    // A 5-star review was saved elsewhere; the old card is tapped at 4 stars.
    const h = await open({ leads: [wonLead('L1')] });
    Object.assign(h.fs.docs['leads/L1'], { reviewReceived: true, reviewRating: 5 });
    await h.tap('[data-cu="review-got"][data-rating="4"]');
    ok('an old card: tapping 4★ writes nothing over a 5★ review saved elsewhere', h.leadWrites().length === 0 && h.log().length === 0 && h.fs.docs['leads/L1'].reviewRating === 5, JSON.stringify(h.fs.writes));
    ok('…a plain message says so, and the question is gone', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job already has a review. Nothing changed.', type: 'info' })
      && h.lead('L1').reviewRating === 5 && !h.$('[data-cu="review-got"]'), JSON.stringify(h.toasts));
  }
  {
    // "Review asked" was saved elsewhere (the date only, as a review-request sender stamps it).
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].reviewRequestedAt = { seconds: 7 };
    await h.tap('[data-cu="review-asked"]');
    ok('an old card: tapping "Yes, I asked" writes nothing when the job already says a review was asked', h.leadWrites().length === 0 && h.log().length === 0, JSON.stringify(h.fs.writes));
    ok('…a plain message says so, and the question is gone', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job already says a review was asked. Nothing changed.', type: 'info' })
      && !h.$('[data-cu="review-asked"]'), JSON.stringify(h.toasts));
  }
  for (const [what, sel, keys] of [['Install dates', '[data-cu="save-inst"]', 'installStartedOn,installFinishedOn'], ['Review asked', '[data-cu="review-asked"]', 'reviewRequested'], ['Review received', '[data-cu="review-got"][data-rating="4"]', 'reviewReceived,reviewRating']]) {
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-11-05');
    const gd = h.ctx.getDoc;
    h.ctx.getDoc = async (ref) => { if (String(ref.path).indexOf('leads/') === 0) { const e = new Error('Failed to get document because the client is offline.'); e.code = 'unavailable'; throw e; } return gd(ref); };
    await h.tap(sel);
    h.ctx.getDoc = gd;
    ok(what + ': when the saved job cannot be read, nothing is written and "Could not save: unavailable"', h.leadWrites().length === 0 && h.log().length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not save: unavailable', type: 'error' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
    h.reset();
    await h.tap(sel);
    ok(what + ': …a second tap with the job readable saves it', h.leadWrites().length === 1 && sortedKeys(h.leadWrites()[0].data) === (keys + ',updatedAt').split(',').sort().join(','), JSON.stringify(h.fs.writes));
  }
  {
    // Install dates saved as a pair; then only the START is corrected elsewhere (the finish is the same): Undo keeps it.
    const h = await open({ leads: [wonLead('L1')] });
    h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    h.fs.docs['leads/L1'].installStartedOn = '2026-11-02';
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('Install dates Undo after only the start was corrected elsewhere: nothing written, 2026-11-02 and 2026-11-05 stay', h.leadWrites().length === 0
      && h.fs.docs['leads/L1'].installStartedOn === '2026-11-02' && h.fs.docs['leads/L1'].installFinishedOn === '2026-11-05', JSON.stringify(h.fs.writes));
    ok('…it leaves the Undo list (also in the saved progress doc)', h.log().length === 0 && h.progressDoc().log.length === 0 && h.lastToast() && h.lastToast().type === 'error', JSON.stringify(h.toasts));
  }
  {
    // Sold by Me, then only the seller's uid is changed elsewhere (the name is the same): Undo keeps it.
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="sold-by"][data-uid="' + UID + '"]');
    h.fs.docs['leads/L1'].soldByUid = 'u-rep3';
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('Sold by Undo after only the uid was changed elsewhere: nothing written, u-rep3 stays', h.leadWrites().length === 0 && h.fs.docs['leads/L1'].soldByUid === 'u-rep3' && h.log().length === 0, JSON.stringify(h.fs.writes));
  }
  {
    // A name-only seller (no uid, an older job) was saved elsewhere before the tap. Whether the card should still ask
    // is Jo's open question (session note). The tap only writes while a name-only job is still asked, so this check
    // depends on today's answer: if Jo says "don't ask", the tap writes nothing and this check goes with the other two.
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].soldByName = 'Pat Legacy';
    await h.tap('[data-cu="sold-by"][data-uid="' + UID + '"]');
    h.reset();
    await h.tap('[data-cu="undo"]');
    const u = h.leadWrites();
    ok('[owner to confirm] Undo of Sold by puts back a name saved elsewhere before the tap', u.length === 1 && u[0].data.soldByUid === null && u[0].data.soldByName === 'Pat Legacy'
      && h.fs.docs['leads/L1'].soldByName === 'Pat Legacy' && h.log().length === 0, JSON.stringify(u));
  }
  {
    // The job left the loaded list (archived elsewhere: the dashboard loads only live jobs) before Undo.
    const cases = [
      ['an optional answer', async (h) => h.tap('[data-cu="work-cat"][data-key="siding"]'), (d) => d.workCategory === null, 'Kind of work: siding'],
      ['a change order', async (h) => { h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250'); return h.tap('[data-cu="add-co"]'); }, (d) => d.jobValue === 9800 && d.changeOrders === null, 'Change order Extra vent'],
      ['a source answer', async (h) => h.tap('[data-cu="source"][data-key="google"]'), (d) => d.confirmedSource === null, 'Source google'],
    ];
    for (const [what, answer, undone, label] of cases) {
      const h = await open({ leads: [wonLead('L1')] });
      await answer(h);
      h.ctx._leads = h.ctx._leads.filter((l) => l.id !== 'L1');
      h.reset();
      await h.tap('[data-cu="undo"]');
      ok('Undo of ' + what + ' on a job no longer in the loaded list still undoes it (one write, "Undone")', h.leadWrites().length === 1 && undone(h.fs.docs['leads/L1']) && h.log().length === 0
        && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Undone: ' + label + ' — Dana Sample-L1', type: 'success' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
    }
  }
  {
    // The job was deleted elsewhere after the answer: its entry leaves the list, so the entry under it (an answer on
    // another job, L0) can still be undone.
    const earlier = { kind: 'lead', leadId: 'L0', undo: { jobType: null }, wrote: { jobType: 'cash' }, label: 'Paid by cash — Dana Sample-L0', at: NOW - DAY, by: UID };
    const cases = [
      ['an optional answer', async (h) => h.tap('[data-cu="work-cat"][data-key="siding"]'), 'Kind of work: siding'],
      ['a change order', async (h) => { h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250'); return h.tap('[data-cu="add-co"]'); }, 'Change order Extra vent'],
      ['a source answer', async (h) => h.tap('[data-cu="source"][data-key="google"]'), 'Source google'],
    ];
    for (const [what, answer, label] of cases) {
      const h = await open({ leads: [wonLead('L1')], progress: { doneJobs: {}, log: [earlier] } });
      h.fs.docs['leads/L0'] = { jobType: 'cash' };
      await answer(h);
      ok(what + ' was logged on top of the earlier entry', h.log().length === 2 && h.lastLog().leadId === 'L1', JSON.stringify(h.log()));
      delete h.fs.docs['leads/L1'];
      h.reset();
      await h.tap('[data-cu="undo"]');
      ok('Undo of ' + what + ' on a deleted job: nothing written, the entry leaves the list (also in the saved progress doc), a plain message', h.leadWrites().length === 0 && h.log().length === 1 && h.progressDoc().log.length === 1
        && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: GONE(label + ' — Dana Sample-L1'), type: 'error' }), JSON.stringify(h.toasts));
      h.reset();
      await h.tap('[data-cu="undo"]');
      ok('…the next Undo undoes the earlier entry', h.leadWrites().length === 1 && h.leadWrites()[0].path === 'leads/L0' && h.fs.docs['leads/L0'].jobType === null && h.log().length === 0, JSON.stringify(h.fs.writes));
    }
  }
  {
    // An older entry with no record of what it wrote (a close date): the delete shows up as the write's not-found.
    const entry = { kind: 'lead', leadId: 'L9', undo: { closedAt: null, closedAtSource: null }, label: 'Close date 2026-11-01 — Dana Sample-L9', at: NOW - DAY, by: UID };
    const h = await open({ leads: [wonLead('L1')], progress: { doneJobs: {}, log: [entry] } });
    h.fs.failNext = { code: 'not-found' };
    await h.tap('[data-cu="undo"]');
    ok('an older entry whose job was deleted (the write says not-found) leaves the list with the plain message', h.leadWrites().length === 0 && h.log().length === 0
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: GONE('Close date 2026-11-01 — Dana Sample-L9'), type: 'error' }), JSON.stringify(h.toasts));
  }
  {
    // Any other failure still keeps the entry for another try.
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="work-cat"][data-key="siding"]');
    h.fs.failNext = { code: 'unavailable' };
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('an Undo write that fails for another reason keeps the entry and says "Could not undo"', h.log().length === 1 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo: unavailable', type: 'error' }), JSON.stringify(h.toasts));
  }

  // ── 27. Undo of a job that is gone, as production answers it ─────────
  T.section('27. Undo of a job deleted elsewhere: production says permission-denied, and the entry still leaves the list');
  {
    // Measured on the emulator with the real rules: a deleted lead can't be read, updated or read in a transaction
    // (permission-denied, never exists() === false). Each kind of Undo entry, with an earlier entry on L0 under it.
    const earlier = { kind: 'lead', leadId: 'L0', undo: { jobType: null }, wrote: { jobType: 'cash' }, label: 'Paid by cash — Dana Sample-L0', at: NOW - DAY, by: UID };
    const cases = [
      ['an optional answer', (h) => h.tap('[data-cu="work-cat"][data-key="siding"]'), 'Kind of work: siding — Dana Sample-L1'],
      ['a change order', (h) => { h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250'); return h.tap('[data-cu="add-co"]'); }, 'Change order Extra vent — Dana Sample-L1'],
      ['a source answer', (h) => h.tap('[data-cu="source"][data-key="google"]'), 'Source google — Dana Sample-L1'],
      ['a Not a win', (h) => h.tap('[data-cu="not-win"][data-id="L1"]'), 'Not a win: Dana Sample-L1'],
    ];
    for (const [what, answer, label] of cases) {
      for (const shape of ['deleted (production rules)', 'deleted (a read that says it is not there)', 'still there but no longer readable']) {
        const h = await open({ leads: [closedJob('L1', { workCategory: 'roofing' })], roles: true, lostChoice: PRICE, progress: { doneJobs: {}, log: [earlier] }, missingLeadsReadAsAbsent: shape.indexOf('not there') !== -1 });
        h.fs.docs['leads/L0'] = { jobType: 'cash' };
        await answer(h);
        const top = h.lastLog();
        const ok0 = h.log().length === 2 && top && top.leadId === 'L1';
        let undo = null;
        if (shape.indexOf('deleted') === 0) delete h.fs.docs['leads/L1'];
        else {
          // Access lost (the job moved to another company, or this user's role changed): every read of L1 is refused.
          const deny = () => { const e = new Error('Missing or insufficient permissions.'); e.code = 'permission-denied'; return e; };
          const gd = h.ctx.getDoc, rt = h.ctx.runTransaction;
          h.ctx.getDoc = async (ref) => { if (ref.path === 'leads/L1') throw deny(); return gd(ref); };
          h.ctx.runTransaction = async (db, fn) => rt(db, (tx) => fn(Object.assign({}, tx, { get: async (ref) => { if (ref.path === 'leads/L1') throw deny(); return tx.get(ref); } })));
          undo = () => { h.ctx.getDoc = gd; h.ctx.runTransaction = rt; };
        }
        const kept = clone(h.fs.docs['leads/L1'] || null);
        h.reset();
        await h.tap('[data-cu="undo"]');
        if (undo) undo();
        ok('Undo of ' + what + ', job ' + shape + ': nothing written, the entry leaves the list (and the saved progress doc), "the job is gone, or you no longer have access to it"',
          ok0 && h.leadWrites().length === 0 && JSON.stringify(h.fs.docs['leads/L1'] || null) === JSON.stringify(kept) && h.log().length === 1 && h.progressDoc().log.length === 1
          && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: GONE(label), type: 'error' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
        ok('…the Undo bar now names the earlier entry', h.text('.cu-undo-t') === 'Last: Paid by cash — Dana Sample-L0', h.text('.cu-undo-t'));
        h.reset();
        await h.tap('[data-cu="undo"]');
        ok('…and the next Undo undoes it', h.leadWrites().length === 1 && h.leadWrites()[0].path === 'leads/L0' && h.fs.docs['leads/L0'].jobType === null && h.log().length === 0, JSON.stringify(h.fs.writes));
      }
    }
  }
  {
    // A dropped signal on the re-read is not "gone": the entry stays for another try, whatever the kind.
    const cases = [
      ['an optional answer', (h) => h.tap('[data-cu="work-cat"][data-key="siding"]')],
      ['a change order', (h) => { h.type('[data-cu="co-label"]', 'Extra vent'); h.type('[data-cu="co-amt"]', '250'); return h.tap('[data-cu="add-co"]'); }],
      ['a source answer', (h) => h.tap('[data-cu="source"][data-key="google"]')],
    ];
    for (const [what, answer] of cases) {
      for (const code of ['unavailable', 'deadline-exceeded', 'aborted', 'cancelled', 'resource-exhausted']) {
        const h = await open({ leads: [wonLead('L1')] });
        await answer(h);
        const gd = h.ctx.getDoc;
        h.ctx.getDoc = async (ref) => { if (ref.path === 'leads/L1') { const e = new Error('Simulated network trouble.'); e.code = code; throw e; } return gd(ref); };
        h.reset();
        await h.tap('[data-cu="undo"]');
        h.ctx.getDoc = gd;
        ok('Undo of ' + what + ' whose re-read fails with ' + code + ': nothing written, the entry stays, "Could not undo: ' + code + '"', h.leadWrites().length === 0 && h.log().length === 1 && h.progressDoc().log.length === 1
          && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo: ' + code, type: 'error' }), JSON.stringify(h.toasts));
      }
    }
    for (const code of ['unavailable', 'deadline-exceeded', 'aborted', 'cancelled', 'resource-exhausted']) {
      const h = await open({ leads: [closedJob('L1')], roles: true, lostChoice: PRICE });
      await h.tap('[data-cu="not-win"][data-id="L1"]');
      const rt = h.ctx.runTransaction;
      h.ctx.runTransaction = async (db, fn) => rt(db, (tx) => fn(Object.assign({}, tx, { get: async () => { const e = new Error('Simulated network trouble.'); e.code = code; throw e; } })));
      h.reset();
      await h.tap('[data-cu="undo"]');
      h.ctx.runTransaction = rt;
      ok('Not a win Undo whose read fails with ' + code + ': the entry stays, "Try again"', h.leadWrites().length === 0 && h.log().length === 1
        && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo "Not a win: Dana Sample-L1" (' + code + '). Try again.', type: 'error' }), JSON.stringify(h.toasts));
    }
  }
  {
    // An older entry with no record of what it wrote has no re-read: its write is what production refuses.
    const entry = { kind: 'lead', leadId: 'L9', undo: { closedAt: null, closedAtSource: null }, label: 'Close date 2026-11-01 — Dana Sample-L9', at: NOW - DAY, by: UID };
    const h = await open({ leads: [wonLead('L1')], progress: { doneJobs: {}, log: [entry] } });
    await h.tap('[data-cu="undo"]');
    ok('an older entry whose job was deleted (production refuses the write: permission-denied) leaves the list, "the job is gone"', h.leadWrites().length === 0 && h.log().length === 0
      && h.progressDoc().log.length === 0 && !h.fs.docs['leads/L9'] && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: GONE('Close date 2026-11-01 — Dana Sample-L9'), type: 'error' }), JSON.stringify(h.toasts));
  }
  {
    // A write refused for a reason that says nothing about the job (not permission-denied or not-found) keeps the entry.
    const h = await open({ leads: [wonLead('L1')] });
    await h.tap('[data-cu="work-cat"][data-key="siding"]');
    h.fs.failNext = { code: 'invalid-argument' };
    h.reset();
    await h.tap('[data-cu="undo"]');
    ok('an Undo write refused for another reason (invalid-argument) keeps the entry: "Could not undo: invalid-argument"', h.log().length === 1
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo: invalid-argument', type: 'error' }), JSON.stringify(h.toasts));
  }

  // ── 28. Install dates: the order is checked against the dates saved since ──
  T.section('28. Install dates: a date saved elsewhere since the card was drawn is part of the order check');
  {
    // The card was drawn with no install dates; a start of 2026-11-20 was then saved by the same job's Catch-up card in another tab or on a second phone.
    // On the old card the owner types only a finish, 2026-11-05, and taps Save.
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].installStartedOn = '2026-11-20';
    h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('a finish before a start saved elsewhere: nothing written, nothing logged, the saved start stays', h.leadWrites().length === 0 && h.log().length === 0
      && h.fs.docs['leads/L1'].installStartedOn === '2026-11-20' && h.fs.docs['leads/L1'].installFinishedOn === undefined, JSON.stringify(h.fs.writes));
    ok('…"This job now has a start of Nov 20, after that finish. Nothing changed.", and the card keeps what was typed', JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job now has a start of Nov 20, after that finish. Nothing changed.', type: 'error' })
      && !!h.$('[data-cu="save-inst"]') && h.$('[data-cu="inst-finish"]').value === '2026-11-05', JSON.stringify(h.toasts));
  }
  {
    // The other way round: a finish of 2026-11-02 was saved elsewhere; the owner types only a start, 2026-11-10.
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].installFinishedOn = '2026-11-02';
    h.type('[data-cu="inst-start"]', '2026-11-10');
    await h.tap('[data-cu="save-inst"]');
    ok('a start after a finish saved elsewhere: nothing written, "This job now has a finish of Nov 2, before that start. Nothing changed."', h.leadWrites().length === 0 && h.log().length === 0
      && h.fs.docs['leads/L1'].installStartedOn === undefined && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job now has a finish of Nov 2, before that start. Nothing changed.', type: 'error' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
  }
  {
    // A typed date wins over the saved one for its own field: the saved start is replaced only when the card showed it.
    const h = await open({ leads: [wonLead('L1', { installStartedOn: '2026-11-20' })] });
    h.type('[data-cu="inst-start"]', '2026-11-01'); h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('a start shown on the card and changed before a finish: saved (the typed start counts, not the old one)', h.leadWrites().length === 1
      && JSON.stringify(h.leadWrites()[0].data) === JSON.stringify({ installStartedOn: '2026-11-01', installFinishedOn: '2026-11-05', updatedAt: h.TS }), JSON.stringify(h.fs.writes));
  }
  {
    // In order with the start saved elsewhere (same day counts): saved as before.
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].installStartedOn = '2026-11-05';
    h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('a finish on the same day as a start saved elsewhere is saved', h.leadWrites().length === 1
      && JSON.stringify(h.leadWrites()[0].data) === JSON.stringify({ installFinishedOn: '2026-11-05', updatedAt: h.TS }) && h.lastToast() && h.lastToast().msg === 'Saved ✓', JSON.stringify(h.fs.writes));
  }

  // ── 29. Undo of a lost reason whose job is gone (2026-12-10, round 4 fixer) ──
  T.section('29. Undo of a lost reason ("leads" entry): a job deleted since is skipped, the rest go back, the entry leaves the list');
  {
    const earlier = { kind: 'lead', leadId: 'L0', undo: { jobType: null }, wrote: { jobType: 'cash' }, label: 'Paid by cash — Dana Sample-L0', at: NOW - DAY, by: UID };
    const lostJob = (id) => ({ id, firstName: 'Lee', lastName: 'Lost-' + id, address: id + ' Oak St', stage: 'lost', createdAt: NOW - 20 * DAY, closedAt: NOW - DAY });
    const BACK = { lostReasonKey: null, lostReason: null, lostReasonNote: null };
    {
      // One job: the reason is saved on the Lost tab, then the job is deleted for good.
      const h = await open({ leads: [lostJob('X1')], progress: { doneJobs: {}, log: [earlier] } });
      h.fs.docs['leads/L0'] = { jobType: 'cash' };
      await h.tap('[data-cu="tab"][data-tab="lost"]');
      await h.tap('[data-cu="lost-reason"][data-key="price"]');
      const top = h.lastLog();
      const ok0 = h.log().length === 2 && top && top.kind === 'leads' && top.items.length === 1;
      delete h.fs.docs['leads/X1'];
      h.reset();
      await h.tap('[data-cu="undo"]');
      ok('Undo of a lost reason whose one job was deleted: nothing written, the entry leaves the list (and the saved progress doc), "the job is gone"',
        ok0 && h.leadWrites().length === 0 && h.log().length === 1 && h.progressDoc().log.length === 1 && !h.fs.docs['leads/X1']
        && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: GONE('Lost: Price — Lee Lost-X1 (1)'), type: 'error' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
      ok('…the Undo bar names the earlier entry', h.text('.cu-undo-t') === 'Last: Paid by cash — Dana Sample-L0', h.text('.cu-undo-t'));
      h.reset();
      await h.tap('[data-cu="undo"]');
      ok('…and the next Undo undoes it', h.leadWrites().length === 1 && h.leadWrites()[0].path === 'leads/L0' && h.fs.docs['leads/L0'].jobType === null && h.log().length === 0, JSON.stringify(h.fs.writes));
    }
    {
      // "Same reason for all" on three jobs; the middle one is deleted for good before Undo.
      const h = await open({ leads: [lostJob('X1'), lostJob('X2'), lostJob('X3')], lostChoice: { key: 'price', note: '', fields: { lostReasonKey: 'price', lostReason: 'Price', lostReasonNote: null } }, progress: { doneJobs: {}, log: [earlier] } });
      h.fs.docs['leads/L0'] = { jobType: 'cash' };
      await h.tap('[data-cu="tab"][data-tab="lost"]');
      await h.tap('[data-cu="lost-bulk"]');
      const top = h.lastLog();
      const ok0 = h.log().length === 2 && top && top.kind === 'leads' && top.items.length === 3 && top.label === 'Lost: Price on all (3)';
      delete h.fs.docs['leads/X2'];
      h.reset();
      await h.tap('[data-cu="undo"]');
      const w = h.leadWrites();
      ok('Undo of "on all" with one job deleted: the other two are written back (and only them), the deleted one is not brought back',
        ok0 && w.length === 2 && w[0].path === 'leads/X1' && w[1].path === 'leads/X3' && !h.fs.docs['leads/X2']
        && w.every((x) => JSON.stringify(x.data) === JSON.stringify(Object.assign({}, BACK, { updatedAt: h.TS })))
        && h.lead('X1').lostReasonKey === null && h.lead('X3').lostReasonKey === null, JSON.stringify(h.fs.writes));
      ok('…the entry leaves the list and the saved progress doc', h.log().length === 1 && h.progressDoc().log.length === 1 && h.lastLog().leadId === 'L0', JSON.stringify(h.log()));
      ok('…and the message says how many went back and that one job is gone (an info, not a success)',
        JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Undid "Lost: Price on all (3)" on 2 jobs. 1 job is gone, or you no longer have access to it.', type: 'info' }), JSON.stringify(h.toasts));
      ok('…the Lost tab shows the two jobs as asked again', h.$$('[data-cu-card="lost"]').length >= 1 && h.text('.cu-undo-t') === 'Last: Paid by cash — Dana Sample-L0', h.text('.cu-undo-t'));
      ok('…the deleted job is not put back in the queue: its copy in memory keeps its reason, "1 of 3 losses have a reason"',
        h.lead('X2').lostReasonKey === 'price' && h.text('[data-cu-progress]') === '1 of 3 losses have a reason', JSON.stringify({ X2: h.lead('X2').lostReasonKey, progress: h.text('[data-cu-progress]') }));
      h.reset();
      await h.tap('[data-cu="undo"]');
      ok('…and the next Undo undoes the earlier entry', h.leadWrites().length === 1 && h.leadWrites()[0].path === 'leads/L0' && h.log().length === 0, JSON.stringify(h.fs.writes));
    }
    {
      // Saved entries after a reload: two of three gone, then all gone.
      const items = ['X1', 'X2', 'X3'].map((id) => ({ leadId: id, undo: BACK }));
      const entry = { kind: 'leads', label: 'Lost: Price on all (3)', items, at: NOW - DAY, by: UID };
      const h = await open({ leads: [lostJob('X3')], progress: { doneJobs: {}, log: [earlier, entry] } });
      h.fs.docs['leads/L0'] = { jobType: 'cash' };
      await h.tap('[data-cu="undo"]');
      ok('two of three gone: the one left is written back, "2 jobs are gone"', h.leadWrites().length === 1 && h.leadWrites()[0].path === 'leads/X3' && h.log().length === 1
        && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Undid "Lost: Price on all (3)" on 1 job. 2 jobs are gone, or you no longer have access to them.', type: 'info' }), JSON.stringify(h.toasts));
      const g = await open({ leads: [wonLead('L1')], progress: { doneJobs: {}, log: [earlier, entry] } });
      g.fs.docs['leads/L0'] = { jobType: 'cash' };
      await g.tap('[data-cu="undo"]');
      ok('every job gone: nothing written, the entry leaves the list, "all 3 jobs are gone"', g.leadWrites().length === 0 && g.log().length === 1 && g.progressDoc().log.length === 1
        && JSON.stringify(g.lastToast()) === JSON.stringify({ msg: 'Can\'t undo "Lost: Price on all (3)": all 3 jobs are gone, or you no longer have access to them. Removed from the Undo list.', type: 'error' }), JSON.stringify(g.toasts));
    }
    for (const code of ['unavailable', 'deadline-exceeded', 'aborted', 'cancelled', 'resource-exhausted']) {
      // A dropped signal is not "gone": the entry stays for another try.
      const items = ['X1', 'X2'].map((id) => ({ leadId: id, undo: BACK }));
      const entry = { kind: 'leads', label: 'Lost: Price on all (2)', items, at: NOW - DAY, by: UID };
      const h = await open({ leads: [lostJob('X1'), lostJob('X2')], progress: { doneJobs: {}, log: [entry] } });
      h.fs.failNext = { code };
      await h.tap('[data-cu="undo"]');
      ok('a lost-reason Undo whose write fails with ' + code + ': the entry stays, "Could not undo: ' + code + '"', h.log().length === 1 && h.progressDoc().log.length === 1
        && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Could not undo: ' + code, type: 'error' }), JSON.stringify(h.toasts));
    }
  }

  // ── 30. Install dates: a date saved since is named when it breaks the order (2026-12-10, round 4 fixer) ──
  T.section('30. Install dates: when the date that breaks the order was saved since, the message names it');
  {
    // The same job's Catch-up card, in another tab or on a second phone, saved a start of 2026-11-20 after this card was drawn.
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].installStartedOn = '2026-11-20';
    h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('a typed finish before a start saved since: "This job now has a start of Nov 20, after that finish. Nothing changed."',
      h.leadWrites().length === 0 && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job now has a start of Nov 20, after that finish. Nothing changed.', type: 'error' })
      && h.$('[data-cu="inst-finish"]').value === '2026-11-05', JSON.stringify(h.toasts));
    const g = await open({ leads: [wonLead('L1')] });
    g.fs.docs['leads/L1'].installFinishedOn = '2026-11-05';
    g.type('[data-cu="inst-start"]', '2026-11-10');
    await g.tap('[data-cu="save-inst"]');
    ok('a typed start after a finish saved since: "This job now has a finish of Nov 5, before that start. Nothing changed."',
      g.leadWrites().length === 0 && JSON.stringify(g.lastToast()) === JSON.stringify({ msg: 'This job now has a finish of Nov 5, before that start. Nothing changed.', type: 'error' })
      && g.$('[data-cu="inst-start"]').value === '2026-11-10', JSON.stringify(g.toasts));
    const b = await open({ leads: [wonLead('L1')] });
    b.type('[data-cu="inst-start"]', '2026-11-10'); b.type('[data-cu="inst-finish"]', '2026-11-05');
    await b.tap('[data-cu="save-inst"]');
    ok('both dates typed out of order: "Start can\'t be after finish", as before', b.leadWrites().length === 0
      && JSON.stringify(b.lastToast()) === JSON.stringify({ msg: 'Start can\'t be after finish', type: 'error' }), JSON.stringify(b.toasts));
  }
  {
    // The mirror of section 28's third block: a typed finish wins over the finish the card showed.
    const h = await open({ leads: [wonLead('L1', { installFinishedOn: '2026-11-01' })] });
    h.type('[data-cu="inst-start"]', '2026-11-03'); h.type('[data-cu="inst-finish"]', '2026-11-05');
    await h.tap('[data-cu="save-inst"]');
    ok('a finish shown on the card and changed after a new start: saved (the typed finish counts, not the old one)', h.leadWrites().length === 1
      && JSON.stringify(h.leadWrites()[0].data) === JSON.stringify({ installStartedOn: '2026-11-03', installFinishedOn: '2026-11-05', updatedAt: h.TS }), JSON.stringify(h.fs.writes) + JSON.stringify(h.toasts));
  }

  // ── 31. Install dates in two different years: the saved date carries its year (2026-12-10, round 5 fixer) ──
  T.section('31. Install dates: a saved date from another year than the typed one is named with its year');
  {
    // A start of 2026-11-20 was saved elsewhere; on the old card the owner types a finish of 2025-11-25 (wrong year).
    const h = await open({ leads: [wonLead('L1')] });
    h.fs.docs['leads/L1'].installStartedOn = '2026-11-20';
    h.type('[data-cu="inst-finish"]', '2025-11-25');
    await h.tap('[data-cu="save-inst"]');
    ok('a typed finish a year before a start saved since: nothing written, "This job now has a start of Nov 20, 2026, after that finish. Nothing changed."',
      h.leadWrites().length === 0 && h.log().length === 0 && h.fs.docs['leads/L1'].installFinishedOn === undefined
      && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'This job now has a start of Nov 20, 2026, after that finish. Nothing changed.', type: 'error' }), JSON.stringify(h.toasts) + JSON.stringify(h.fs.writes));
    // The mirror: a finish of 2025-11-25 was saved elsewhere; the owner types a start of 2026-11-20.
    const g = await open({ leads: [wonLead('L1')] });
    g.fs.docs['leads/L1'].installFinishedOn = '2025-11-25';
    g.type('[data-cu="inst-start"]', '2026-11-20');
    await g.tap('[data-cu="save-inst"]');
    ok('a typed start a year after a finish saved since: nothing written, "This job now has a finish of Nov 25, 2025, before that start. Nothing changed."',
      g.leadWrites().length === 0 && g.log().length === 0 && g.fs.docs['leads/L1'].installStartedOn === undefined
      && JSON.stringify(g.lastToast()) === JSON.stringify({ msg: 'This job now has a finish of Nov 25, 2025, before that start. Nothing changed.', type: 'error' }), JSON.stringify(g.toasts) + JSON.stringify(g.fs.writes));
    // No second phone: the card shows a start, the owner clears it and types a finish from the year before.
    const c = await open({ leads: [wonLead('L1', { installStartedOn: '2026-11-20' })] });
    c.type('[data-cu="inst-start"]', ''); c.type('[data-cu="inst-finish"]', '2025-11-25');
    await c.tap('[data-cu="save-inst"]');
    ok('a start shown on the card, cleared, and a finish from the year before typed: "This job now has a start of Nov 20, 2026, after that finish. Nothing changed."',
      c.leadWrites().length === 0 && JSON.stringify(c.lastToast()) === JSON.stringify({ msg: 'This job now has a start of Nov 20, 2026, after that finish. Nothing changed.', type: 'error' }), JSON.stringify(c.toasts) + JSON.stringify(c.fs.writes));
    // Across New Year: a start of 2026-01-05 saved since, a finish of 2025-12-30 typed.
    const y = await open({ leads: [wonLead('L1')] });
    y.fs.docs['leads/L1'].installStartedOn = '2026-01-05';
    y.type('[data-cu="inst-finish"]', '2025-12-30');
    await y.tap('[data-cu="save-inst"]');
    ok('across New Year: "This job now has a start of Jan 5, 2026, after that finish. Nothing changed."', y.leadWrites().length === 0
      && JSON.stringify(y.lastToast()) === JSON.stringify({ msg: 'This job now has a start of Jan 5, 2026, after that finish. Nothing changed.', type: 'error' }), JSON.stringify(y.toasts));
  }

  // ── 32. Lost-reason Undo with a job gone: the queue after it, and every job gone (2026-12-10, round 5 fixer) ──
  T.section('32. Lost-reason Undo: a deleted job stays out of the Lost queue, and "all N jobs are gone" when every job is');
  {
    const lostJob = (id) => ({ id, firstName: 'Lee', lastName: 'Lost-' + id, address: id + ' Oak St', stage: 'lost', createdAt: NOW - 20 * DAY, closedAt: NOW - DAY });
    const BACK = { lostReasonKey: null, lostReason: null, lostReasonNote: null };
    {
      // "Same reason for all" on three jobs, the middle one deleted for good, Undo; then the owner answers the cards in turn.
      const h = await open({ leads: [lostJob('X1'), lostJob('X2'), lostJob('X3')], lostChoice: { key: 'price', note: '', fields: { lostReasonKey: 'price', lostReason: 'Price', lostReasonNote: null } } });
      await h.tap('[data-cu="tab"][data-tab="lost"]');
      await h.tap('[data-cu="lost-bulk"]');
      delete h.fs.docs['leads/X2'];
      await h.tap('[data-cu="undo"]');
      const asked = [];
      for (let i = 0; i < 4 && h.$('[data-cu-card="lost"]'); i++) {
        asked.push(h.$('[data-cu-card="lost"]').getAttribute('data-id'));
        await h.tap('[data-cu="lost-reason"][data-key="price"]');
      }
      ok('after the Undo the cards asked are exactly X1 then X3 (the deleted X2 is never asked)', JSON.stringify(asked) === JSON.stringify(['X1', 'X3']), JSON.stringify(asked));
      ok('…then no Lost card is left: "3 of 3 losses have a reason", "Every loss has a reason ✓"', !h.$('[data-cu-card="lost"]')
        && h.text('[data-cu-progress]') === '3 of 3 losses have a reason' && h.text('.cu-empty') === 'Every loss has a reason ✓', h.text('[data-cu-progress]') + ' | ' + h.text('.cu-empty'));
    }
    {
      // A saved two-job entry with both jobs gone, and a saved one-job entry with its job gone.
      const two = { kind: 'leads', label: 'Lost: Price on all (2)', items: ['X1', 'X2'].map((id) => ({ leadId: id, undo: BACK })), at: NOW - DAY, by: UID };
      const h = await open({ leads: [wonLead('L1')], progress: { doneJobs: {}, log: [two] } });
      await h.tap('[data-cu="undo"]');
      ok('two jobs, both gone: nothing written, the entry leaves the list, "all 2 jobs are gone"', h.leadWrites().length === 0 && h.log().length === 0 && h.progressDoc().log.length === 0
        && JSON.stringify(h.lastToast()) === JSON.stringify({ msg: 'Can\'t undo "Lost: Price on all (2)": all 2 jobs are gone, or you no longer have access to them. Removed from the Undo list.', type: 'error' }), JSON.stringify(h.toasts));
      const one = { kind: 'leads', label: 'Lost: Price — Lee Lost-X1 (1)', items: [{ leadId: 'X1', undo: BACK }], at: NOW - DAY, by: UID };
      const g = await open({ leads: [wonLead('L1')], progress: { doneJobs: {}, log: [one] } });
      await g.tap('[data-cu="undo"]');
      ok('one job, gone: the one-job wording stays, "the job is gone"', g.leadWrites().length === 0 && g.log().length === 0
        && JSON.stringify(g.lastToast()) === JSON.stringify({ msg: GONE('Lost: Price — Lee Lost-X1 (1)'), type: 'error' }), JSON.stringify(g.toasts));
    }
  }

  // ── Last: the fake refused every undefined the way the SDK does ───────
  T.section('Every write in this suite is one the Firestore SDK accepts (no undefined anywhere in it)');
  {
    let err = null;
    const h = await open({ leads: [wonLead('L1')] });
    try { await h.ctx.updateDoc(h.ctx.doc(null, 'leads', 'L1'), { a: { b: [1, undefined] } }); } catch (e) { err = e; }
    const hit = UNDEF_HITS.pop();
    ok('the fake refuses a nested undefined the way the SDK does (invalid-argument, nothing stored)', !!err && err.code === 'invalid-argument' && /a\.b\[1\]/.test(err.message) && h.fs.writes.length === 0 && /a\.b\[1\]/.test(hit || ''), String(err && err.message));
  }
  ok('no write anywhere in this suite carried undefined', UNDEF_HITS.length === 0, UNDEF_HITS.join(' | '));

  T.done();
})().catch((e) => { console.error(e); process.exitCode = 1; });
