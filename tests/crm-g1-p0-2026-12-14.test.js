#!/usr/bin/env node
/**
 * CRM P0 data fixes, group 1 (2026-12-14): CRM-004, 006, 007, 009, 012, 015.
 * (CRM-001: stage-history-actor-2026-12-14; CRM-002/003/005:
 * crm-g1-invoice-panel-2026-12-14.)
 *
 *   CRM-004  an estimate made outside the builder can be logged with its
 *            number, date, status and valid-through; estimate PDFs in Files
 *            with no estimate are offered; the list never sits on a stale
 *            placeholder after a failed read.
 *   CRM-006  paid in full → ASK to close (never auto-close); closing asks
 *            whether to close the open reminders or keep them.
 *   CRM-007  the same reminder made twice is one task.
 *   CRM-009  changing job type in "+ Add job" keeps the picked stage.
 *   CRM-012  the leads export lists the same records as the pipeline; the
 *            duplicate report is read-only.
 *   CRM-015  no AI guess is labelled as county auditor data.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
function lift(src, name) {
  let start = src.indexOf('async function ' + name + '(');
  if (start === -1) start = src.indexOf('function ' + name + '(');
  if (start === -1) return '';
  let depth = 0, i = src.indexOf('{', src.indexOf(')', start));
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { i++; break; }
  }
  return src.slice(start, i);
}
// The body of `window.<name> = async function () { … }`.
function liftAssigned(src, name) {
  const start = src.indexOf('window.' + name + ' = async function');
  if (start === -1) return '';
  let depth = 0, i = src.indexOf('{', start);
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { i++; break; }
  }
  return src.slice(start, i);
}
// An in-memory Admin Firestore with transactions (the shape of
// tests/money-getting-paid-2026-10-03.test.js makeDb), for draftFinalAtInstall.
function makeTxDb(seed) {
  const store = new Map(Object.entries(seed || {}).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
  const writes = [];
  const clone = (d) => JSON.parse(JSON.stringify(d));
  const ref = (p) => ({
    path: p, id: p.split('/').pop(),
    collection: (c) => col(p + '/' + c),
    async get() { const d = store.get(p); return { exists: d !== undefined, data: () => (d === undefined ? undefined : clone(d)) }; },
  });
  const query = (c, filters, lim) => ({
    where: (f, op, v) => query(c, filters.concat([[f, op, v]]), lim),
    limit: (n) => query(c, filters, n),
    async get() {
      const docs = [];
      for (const [k, v] of store) {
        const parts = k.split('/');
        if (parts.length !== c.split('/').length + 1 || !k.startsWith(c + '/')) continue;
        if (filters.every(([f, , val]) => v[f] === val)) docs.push({ id: parts[parts.length - 1], data: () => clone(v) });
      }
      return { docs: docs.slice(0, lim || docs.length) };
    },
  });
  const col = (c) => Object.assign({ doc: (id) => ref(c + '/' + id) }, query(c, [], 0));
  return {
    store, writes, collection: col,
    async runTransaction(fn) {
      const pending = [];
      const tx = {
        get: (r) => r.get(),
        create: (r, d) => pending.push(() => { writes.push(['create', r.path]); store.set(r.path, clone(d)); }),
        set: (r, d) => pending.push(() => { writes.push(['set', r.path]); store.set(r.path, clone(d)); }),
        update: (r, d) => pending.push(() => { writes.push(['update', r.path]); store.set(r.path, Object.assign(store.get(r.path) || {}, clone(d))); }),
      };
      const out = await fn(tx);
      pending.forEach((f) => f());
      return out;
    },
  };
}
// A tiny element: value / innerHTML / hidden / textContent and its listeners.
function el(id, value) {
  const on = {};
  return { id, value: value == null ? '' : value, innerHTML: '', hidden: false, textContent: '', options: [], selectedIndex: -1, style: {},
    on, addEventListener(t, f) { on[t] = f; }, focus() {}, remove() {}, querySelector: () => null, querySelectorAll: () => [] };
}

function loadInto(file, win, extra) {
  const ctx = Object.assign({ window: win, console, setTimeout, clearTimeout, Promise }, extra || {});
  vm.createContext(ctx);
  vm.runInContext(read(file), ctx, { filename: file });
  return ctx;
}

(async () => {
  console.log('\nCRM-004: logging an outside estimate');
  {
    const L = require(path.join(ROOT, 'docs/pro/js/customer-estimate-log.js'));
    const v = L.normalizeLog({ number: 'NBD-2026-0902-EPPE', date: '2026-09-02', status: 'Sent', validThrough: '2026-10-02', sourceDocId: 'doc1', sourceDocName: 'Eppert estimate.pdf' });
    ok('number, date, status, valid-through and source PDF are kept', v.value && v.value.estimateNumber === 'NBD-2026-0902-EPPE' && v.value.estimateDate === '2026-09-02'
      && v.value.status === 'Sent' && v.value.validThrough === '2026-10-02' && v.value.sourceDocId === 'doc1');
    ok('a sent estimate is no longer forced to Draft', L.normalizeLog({ status: 'Sent' }).value.status === 'Sent');
    ok('an unknown status is refused', !!L.normalizeLog({ status: 'Maybe' }).error);
    ok('valid-through before the estimate date is refused, focus on it', L.normalizeLog({ date: '2026-09-02', validThrough: '2026-09-01' }).focus === 'estimateValidThrough');
    ok('Feb 30 is not a date', !!L.normalizeLog({ date: '2026-02-30' }).error);
    ok('the number is read from a file name', L.guessNumber('Gilkey NBD-2026-1104-GILK-R2.pdf') === 'NBD-2026-1104-GILK-R2');
    const docs = [
      { id: 'd1', name: 'Eppert estimate.pdf', isPdf: true },
      { id: 'd2', name: 'NBD-2026-1104-GILK.pdf', isPdf: true },
      { id: 'd3', name: 'Signed contract.pdf', isPdf: true },
      { id: 'd4', name: 'roof.jpg', isPdf: false },
      { id: 'd5', name: 'Old estimate.pdf', isPdf: true, deleted: true },
    ];
    const un = L.unloggedEstimatePdfs(docs, [{ estimateNumber: 'NBD-2026-1104-GILK' }]);
    ok('estimate PDFs with no estimate are offered (not the contract, photo, deleted or the logged one)', un.map((d) => d.id).join(',') === 'd1', un.map((d) => d.id).join(','));
    ok('…and a PDF logged by sourceDocId is not offered again', L.unloggedEstimatePdfs(docs, [{ sourceDocId: 'd1' }, { estimateNumber: 'NBD-2026-1104-GILK' }]).length === 0);
    ok('the list line shows number, status and valid-through', /^#NBD-1 · Sent · Valid through /.test(L.metaLine({ estimateNumber: 'NBD-1', status: 'Sent', validThrough: '2027-01-15' })));

    const html = read('docs/pro/customer.html');
    ok('the Estimates panel is static markup on every record', /<div id="estimateList">/.test(html));
    ok('Log Estimate has the new fields', ['estimateNumber', 'estimateDate', 'estimateStatus', 'estimateValidThrough', 'estimateSourceDoc'].every((id) => html.indexOf('id="' + id + '"') !== -1));
    // The real Log Estimate save, with the real NBDEstimateLog reading the form.
    async function saveWith(vals) {
      const els = {};
      const get = (id) => els[id] || (els[id] = el(id, vals[id]));
      const adds = [], notes = [];
      const doc = { getElementById: get, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
      const win = { document: doc, _customerId: 'L1', db: {}, auth: { currentUser: { uid: 'u1', email: 'rep@example.test' } },
        collection: (...a) => a.slice(1).join('/'), addDoc: async (c, d) => { adds.push([c, d]); return { id: 'e1' }; },
        serverTimestamp: () => 'TS', doc: () => ({}), updateDoc: async () => {}, getDoc: async () => ({ exists: () => false, data: () => ({}) }),
        closeEstimateModal() {}, loadEstimates() {} };
      const ctx = { window: win, document: doc, auth: win.auth, console: { log() {}, warn() {}, error() {} },
        _nbdNotify: (m) => notes.push(m), closeEstimateModal() {}, loadEstimates() {}, setTimeout, Promise };
      vm.createContext(ctx);
      vm.runInContext(read('docs/pro/js/customer-estimate-log.js'), ctx);
      vm.runInContext(liftAssigned(read('docs/pro/js/customer-photo-report-generator.js'), 'saveEstimate'), ctx);
      await win.saveEstimate();
      return { adds, notes };
    }
    const base = { estimateType: 'Roof', estimateAmount: '8200', estimateNotes: '' };
    const sent = await saveWith(Object.assign({ estimateNumber: 'NBD-2026-0902-EPPE', estimateDate: '2026-09-02', estimateStatus: 'Sent', estimateValidThrough: '2026-10-02' }, base));
    const saved = (sent.adds[0] || [])[1] || {};
    ok('Save writes one estimate with its number, date, Sent status and valid-through', sent.adds.length === 1 && sent.adds[0][0] === 'estimates'
      && saved.status === 'Sent' && saved.estimateNumber === 'NBD-2026-0902-EPPE' && saved.estimateDate === '2026-09-02' && saved.validThrough === '2026-10-02' && saved.amount === 8200, JSON.stringify(saved));
    const bad = await saveWith(Object.assign({ estimateDate: '2026-09-02', estimateValidThrough: '2026-09-01', estimateStatus: 'Sent' }, base));
    ok('…a valid-through before the date saves nothing and says why', bad.adds.length === 0 && bad.notes.some((m) => /before the estimate date/.test(m)));
    const plain = await saveWith(base);
    ok('…an old-style save (no new fields) still saves a Draft', plain.adds.length === 1 && plain.adds[0][1].status === 'Draft');

    // The real loadEstimates, lifted from the module.
    async function loadWith(getDocs) {
      const list = el('estimateList');
      const strips = [];
      const doc = { getElementById: (id) => (id === 'estimateList' ? list : null), querySelectorAll: () => [] };
      const win = { NBDEstimateLog: { renderUnlogged: (a) => strips.push(a), metaLine: () => '' }, dispatchEvent() {} };
      const ctx = { window: win, document: doc, console: { log() {}, warn() {}, error() {} }, CustomEvent: function () {}, _getEstimateDocsForLead: getDocs };
      vm.createContext(ctx);
      vm.runInContext(['_usd', 'loadEstimates'].map((n) => lift(read('docs/pro/js/customer-bootstrap.module.js'), n)).join('\n') + '\nthis.loadEstimates = loadEstimates;', ctx);
      await ctx.loadEstimates('L1');
      return { list, strips, win };
    }
    const failed = await loadWith(async () => { throw new Error('permission-denied'); });
    ok('a failed estimates read shows an error with Try again, not "No estimates yet"', /data-est-error/.test(failed.list.innerHTML)
      && /data-action="loadEstimates" data-arg="L1"/.test(failed.list.innerHTML) && !/No estimates yet/.test(failed.list.innerHTML));
    const none = await loadWith(async () => []);
    ok('an empty list still checks Files for unlogged estimate PDFs (with the empty list)', none.strips.length === 1 && Array.isArray(none.strips[0]) && none.strips[0].length === 0 && /No estimates yet/.test(none.list.innerHTML));
    const some = await loadWith(async () => [{ id: 'e1', data: () => ({ title: 'Roof Estimate', grandTotal: 8200, status: 'Sent' }) }]);
    ok('…and so does a full list', some.strips.length === 1 && /Roof Estimate/.test(some.list.innerHTML));

    // SP-07 (owner decision 2026-12-15): the customer page says "Estimate sent", with the date and the amount, once
    // an estimate has been emailed for signature. Two fields on the estimate (written by the builder at send time).
    const day = new Date(2026, 11, 14, 15, 30);
    const stamp = (d) => ({ toDate: () => d });
    ok('sentLine exists on the module', typeof L.sentLine === 'function');
    if (typeof L.sentLine === 'function') {
      const line = (e) => L.sentLine(e);
      ok('a stamped estimate reads "Estimate sent · date · $amount" (whole dollars with a comma, no cents when there are none)',
        line({ signatureSentAt: stamp(day), signatureSentCents: 1200000 }) === 'Estimate sent · ' + day.toLocaleDateString() + ' · $12,000', line({ signatureSentAt: stamp(day), signatureSentCents: 1200000 }));
      ok('…cents are shown when the amount has them', line({ signatureSentAt: stamp(day), signatureSentCents: 1234567 }) === 'Estimate sent · ' + day.toLocaleDateString() + ' · $12,345.67');
      ok('…small amounts and a single cent digit keep two places', line({ signatureSentAt: stamp(day), signatureSentCents: 9905 }) === 'Estimate sent · ' + day.toLocaleDateString() + ' · $99.05'
        && line({ signatureSentAt: stamp(day), signatureSentCents: 100 }) === 'Estimate sent · ' + day.toLocaleDateString() + ' · $1');
      ok('…a plain Date works as well as a Firestore timestamp', line({ signatureSentAt: day, signatureSentCents: 50000 }) === 'Estimate sent · ' + day.toLocaleDateString() + ' · $500');
      ok('…and the money is computed on whole cents, never on floats', line({ signatureSentAt: day, signatureSentCents: 1000010 }) === 'Estimate sent · ' + day.toLocaleDateString() + ' · $10,000.10');
      const quiet = [
        ['no stamp at all', {}], ['a pending server timestamp (null)', { signatureSentAt: null, signatureSentCents: 50000 }],
        ['a date with no amount', { signatureSentAt: stamp(day) }], ['an amount with no date', { signatureSentCents: 50000 }],
        ['an amount of 0', { signatureSentAt: stamp(day), signatureSentCents: 0 }], ['a negative amount', { signatureSentAt: stamp(day), signatureSentCents: -500 }],
        ['an amount as text', { signatureSentAt: stamp(day), signatureSentCents: '50000' }], ['an amount with a fraction of a cent', { signatureSentAt: stamp(day), signatureSentCents: 1234.5 }],
        ['NaN', { signatureSentAt: stamp(day), signatureSentCents: NaN }], ['an unreadable date', { signatureSentAt: stamp(new Date('nope')), signatureSentCents: 50000 }],
        ['a date that is not a date', { signatureSentAt: 'yesterday', signatureSentCents: 50000 }],
      ];
      quiet.forEach(([what, e]) => ok('no line for ' + what, line(e) === '', line(e)));
      ok('no line for nothing at all', line(null) === '' && line(undefined) === '');
      ok('only the two new fields are read (a cost or margin field on the estimate never reaches the line)',
        line({ signatureSentAt: stamp(day), signatureSentCents: 50000, cost: 123, margin: 0.4, contractorCost: 99 }) === 'Estimate sent · ' + day.toLocaleDateString() + ' · $500');
    }

    // The real row, from the real loadEstimates, with the real module doing the words.
    async function rowsWith(docs) {
      const list = el('estimateList');
      const doc = { getElementById: (id) => (id === 'estimateList' ? list : null), querySelectorAll: () => [] };
      const win = { NBDEstimateLog: Object.assign({}, L, { renderUnlogged() {} }), dispatchEvent() {} };
      const ctx = { window: win, document: doc, console: { log() {}, warn() {}, error() {} }, CustomEvent: function () {}, _getEstimateDocsForLead: async () => docs.map((d) => ({ id: d.id, data: () => d })) };
      vm.createContext(ctx);
      vm.runInContext(['_usd', 'loadEstimates'].map((n) => lift(read('docs/pro/js/customer-bootstrap.module.js'), n)).join('\n') + '\nthis.loadEstimates = loadEstimates;', ctx);
      await ctx.loadEstimates('L1');
      return list.innerHTML;
    }
    const rowHtml = await rowsWith([
      { id: 'eS', title: 'Roof Estimate', grandTotal: 8200, status: 'Sent', signatureSentAt: stamp(day), signatureSentCents: 820000 },
      { id: 'eU', title: 'Gutter Estimate', grandTotal: 1500 },
    ]);
    const rowOf = (id) => { const m = new RegExp('<div class="estimate-item[^>]*data-est-id="' + id + '"[\\s\\S]*?(?=<div class="estimate-item|$)').exec(rowHtml); return m ? m[0] : ''; };
    ok('a stamped estimate shows the sent line under its title, in the same small style as the other line',
      /<div class="est-meta">Estimate sent · [^<]+ · \$8,200<\/div>/.test(rowOf('eS')), rowOf('eS').slice(0, 400));
    ok('…the existing meta line and amount cell are unchanged', /<div class="est-meta">Sent<\/div>/.test(rowOf('eS')) && /<div class="estimate-amount cbx-amount">\$8,200<\/div>/.test(rowOf('eS')), rowOf('eS').slice(0, 600));
    ok('an estimate with no stamp has no sent line', !/Estimate sent/.test(rowOf('eU')) && rowOf('eU').length > 0, rowOf('eU').slice(0, 300));
    ok('the sent line adds no inline style', !/style=/.test(rowOf('eS')));
  }

  console.log('\nCRM-006: paid in full asks; closing asks about reminders');
  {
    const P = require(path.join(ROOT, 'docs/pro/js/job-close-prompts.js'));
    ok('paid in full: countable invoices, none owing', P.paidInFull([{ owedCents: 0, countable: true }]) && !P.paidInFull([{ owedCents: 50000, countable: true }]) && !P.paidInFull([]));
    ok('a payment that clears the balance asks to close', P.shouldAskToClose({ paidInFull: false }, { paidInFull: true }, 'final_payment'));
    ok('…not when it was already paid in full', !P.shouldAskToClose({ paidInFull: true }, { paidInFull: true }, 'final_payment'));
    ok('…not when the job is already closed', !P.shouldAskToClose({ paidInFull: false }, { paidInFull: true }, 'closed'));
    ok('…not when money is still owed', !P.shouldAskToClose(null, { paidInFull: false }, 'final_payment'));
    ok('open reminders: not done, not events, not deleted', P.openReminders([{ id: 'a' }, { id: 'b', done: true }, { id: 'c', type: 'event' }, { id: 'd', deleted: true }]).map((t) => t.id).join() === 'a');

    async function flow(answer, stage) {
      const calls = { asked: 0, moved: [] };
      const win = { document: {}, _currentLead: { id: 'L1', stage }, _nbdInvoicePanel: { leadId: 'L1', paidInFull: true },
        nbdConfirm: async () => { calls.asked++; return answer; },
        progressStage: async (s) => { calls.moved.push(s); return true; } };
      loadInto('docs/pro/js/job-close-prompts.js', win);
      const r = await win.NBDJobClosePrompts.afterPayment('L1', { leadId: 'L1', paidInFull: false });
      return Object.assign(calls, { r });
    }
    const no = await flow(false, 'final_payment');
    ok('"Not now" leaves the job where it is (asked once, nothing moved)', no.asked === 1 && no.moved.length === 0 && no.r === false);
    const yes = await flow(true, 'final_payment');
    ok('yes moves it through progressStage(\'closed\') (same gate and Undo)', yes.moved.join() === 'closed' && yes.r === true);
    const shut = await flow(true, 'closed');
    ok('an already-closed job is not asked', shut.asked === 0);

    async function closeFlow(answer) {
      const writes = [];
      const tasks = [{ id: 't1', text: 'Send final invoice', done: false }, { id: 't2', text: 'Site visit', type: 'event', done: false }, { id: 't3', text: 'Call back', done: false }];
      const win = { document: {}, db: {}, collection: () => ({}), query: () => ({}), where: () => ({}), doc: (...a) => a.slice(1).join('/'),
        getDocs: async () => ({ docs: tasks.map((t) => ({ id: t.id, data: () => t })) }),
        updateDoc: async (ref, patch) => { writes.push([ref, patch]); },
        serverTimestamp: () => 'TS', nbdConfirm: async () => answer, showToast: () => {} };
      loadInto('docs/pro/js/job-close-prompts.js', win);
      const n = await win.NBDJobClosePrompts.afterClose('L1');
      return { n, writes };
    }
    const keep = await closeFlow(false);
    ok('closing a job with reminders asks; Cancel keeps them open (no write)', keep.n === 0 && keep.writes.length === 0);
    const close = await closeFlow(true);
    ok('yes closes the two reminders, not the event', close.n === 2 && close.writes.map((w) => w[0]).join() === 'leads/L1/tasks/t1,leads/L1/tasks/t3' && close.writes.every((w) => w[1].done === true));
    const boot = read('docs/pro/js/customer-bootstrap.module.js');
    ok('progressStage asks about reminders after a move into Closed', /NBDJobClosePrompts\.afterClose\(window\._customerId\)/.test(boot));
    const ui = read('docs/pro/js/customer-tasks-ui.js');
    ok('Mark Paid and Record payment ask after the panel repaints (no auto-close)', (ui.match(/NBDJobClosePrompts\.afterPayment\(/g) || []).length === 2 && !/progressStage\('closed'\)/.test(ui));
  }

  console.log('\nCRM-007: one open copy per reminder');
  {
    const E = require(path.join(ROOT, 'docs/pro/js/lead-events.js'));
    ok('same open text = duplicate (case, spaces, a trailing period)', !!E.openDuplicateIn([{ id: 'a', text: 'Send final invoice', done: false }], { text: '  send FINAL invoice. ' }));
    ok('a done task is not a duplicate', !E.openDuplicateIn([{ id: 'a', text: 'Send final invoice', done: true }], { text: 'Send final invoice' }));
    const ev = (d) => ({ type: 'event', text: 'Site visit', eventAt: d });
    ok('an event on the same day is a duplicate', !!E.openDuplicateIn([Object.assign({ id: 'e' }, ev('2026-12-15T14:00:00Z'))], ev('2026-12-15T16:00:00Z')));
    ok('…on another day it is not', !E.openDuplicateIn([Object.assign({ id: 'e' }, ev('2026-12-15T14:00:00Z'))], ev('2026-12-16T14:00:00Z')));
    ok('a task and an event with one title are not the same', !E.openDuplicateIn([{ id: 'a', text: 'Site visit' }], ev('2026-12-15T14:00:00Z')));

    // The real writers, twice: one doc.
    function store() {
      const docs = [];
      return {
        docs,
        win: {
          document: {}, db: {}, auth: { currentUser: { uid: 'u1', email: 'u@example.test' } },
          collection: (...a) => a.slice(1).join('/'), query: (c) => c, where: () => ({}),
          getDocs: async () => ({ docs: docs.filter((d) => d.data.done === false).map((d) => ({ id: d.id, data: () => d.data })) }),
          addDoc: async (col, data) => { const id = 'n' + (docs.length + 1); docs.push({ id, col, data }); return { id }; },
          serverTimestamp: () => 'TS',
        },
      };
    }
    {
      const S = store();
      loadInto('docs/pro/js/lead-events.js', S.win);
      const a = await S.win.NBDLeadEvents.add('L1', { title: 'Site visit', when: '2026-12-15T14:30' });
      const b = await S.win.NBDLeadEvents.add('L1', { title: 'Site visit', when: '2026-12-15T14:30' });
      ok('NBDLeadEvents.add twice → one event, the second returns the first\'s id', S.docs.length === 1 && a === b);
    }
    {
      const S = store();
      loadInto('docs/pro/js/lead-events.js', S.win);
      const src = read('docs/pro/js/promise-ui.js');
      const fn = lift(src, 'createTask');
      const ctx = { w: S.win, uid: () => 'u1', ts: () => 'TS', pushCache: () => {}, changed: () => {}, Object, Promise };
      vm.createContext(ctx);
      vm.runInContext(fn + '\nthis.createTask = createTask;', ctx);
      const built = { text: 'Call back with the color pick', kind: 'callback', done: false, dueDate: '2026-12-16' };
      const a = await ctx.createTask({ id: 'L1', userId: 'u1' }, built);
      const b = await ctx.createTask({ id: 'L1', userId: 'u1' }, built);
      ok('promise createTask twice → one task', S.docs.length === 1 && a === b);
    }
    {
      // Quick capture, run for real: "Send final invoice" said twice and
      // "Call back" already open on the lead → one new task.
      const S = store();
      S.docs.push({ id: 'old', col: 'leads/L1/tasks', data: { text: 'Call back', done: false } });
      loadInto('docs/pro/js/lead-events.js', S.win);
      const toasts = [];
      const fb = { db: {}, collection: S.win.collection, addDoc: S.win.addDoc, updateDoc: async () => {}, doc: () => ({}), serverTimestamp: () => 'TS' };
      const ctx = { window: Object.assign(S.win, { _user: { uid: 'u1' }, dispatchEvent() {} }), CustomEvent: function () {}, console: { warn() {} },
        _currentResult: { transcript: 't', summary: { overview: 'o', actionItems: ['Send final invoice', 'send final invoice.', 'Call back'] } },
        _ensureFirestore: async () => fb, toast: (m) => toasts.push(m), close() {}, Promise };
      vm.createContext(ctx);
      vm.runInContext(lift(read('docs/pro/js/quick-capture.js'), '_saveTasksToLead') + '\nthis.run = _saveTasksToLead;', ctx);
      await ctx.run('L1');
      const tasks = S.docs.filter((d) => d.col === 'leads/L1/tasks');
      ok('quick capture adds one task, not three (said twice, and one already open)', tasks.length === 2 && tasks.filter((d) => /final invoice/i.test(d.data.text)).length === 1, JSON.stringify(tasks.map((d) => d.data.text)));
      ok('…and says how many were already there', toasts.some((m) => /Added 1 task/.test(m) && /2 already on this customer/.test(m)), toasts.join(' | '));
    }
    {
      const D = require(path.join(ROOT, 'functions/deposit-draft-logic.js'));
      const open = [{ id: 'send-final-invoice-job', actionId: 'send_final_invoice', jobId: null, done: false }];
      ok('install-day: an open "Send final invoice" with no job blocks a second for the job', !!D.openFinalTaskFor(open, 'j1'));
      ok('…the same job blocks it too', !!D.openFinalTaskFor([{ id: 'x', actionId: 'send_final_invoice', jobId: 'j1' }], 'j1'));
      ok('…another job\'s final invoice does not', !D.openFinalTaskFor([{ id: 'x', actionId: 'send_final_invoice', jobId: 'j2' }], 'j1'));
      ok('…a done one does not', !D.openFinalTaskFor([{ id: 'x', actionId: 'send_final_invoice', jobId: 'j1', done: true }], 'j1'));
      let DD = null;
      try { DD = require(path.join(ROOT, 'functions/deposit-draft.js')); } catch (e) { ok('loads functions/deposit-draft.js', false, e.message); }
      if (DD) {
        const lead = { userId: 'u1', companyId: 'u1', firstName: 'Pat', lastName: 'Test', address: '12 Main St, Milford, OH 45150', jobType: 'cash',
          stage: 'install_complete', primaryEstimateId: 'E1', activeJobId: 'j1' };
        const est = { leadId: 'L1', userId: 'u1', companyId: 'u1', priceMode: 'per-sq', prices: { better: 9240 }, selectedTier: 'better', grandTotal: 9240, taxRate: 0, mode: 'cash', jobId: 'j1' };
        const deps = { FieldValue: { serverTimestamp: () => '__TS__' }, logger: { info() {}, warn() {}, error() {} }, now: () => Date.parse('2026-12-14T15:00:00Z') };
        const db = makeTxDb({ 'leads/L1': lead, 'estimates/E1': est, 'leads/L1/jobs/j1': { title: 'Roof' },
          'leads/L1/tasks/send-final-invoice-job': { text: '🧾 Send final invoice', actionId: 'send_final_invoice', jobId: null, done: false } });
        const out = await DD.draftFinalAtInstall(db, { leadId: 'L1', sourceId: 's' }, deps);
        const taskWrites = db.writes.filter((w) => /^leads\/L1\/tasks\//.test(w[1]));
        ok('install day with an open "Send final invoice" already there → no second task', taskWrites.length === 0 && out.taskId === 'send-final-invoice-job' && out.taskCreated === false, JSON.stringify(out) + ' ' + JSON.stringify(db.writes));
        const db2 = makeTxDb({ 'leads/L1': lead, 'estimates/E1': est, 'leads/L1/jobs/j1': { title: 'Roof' } });
        const out2 = await DD.draftFinalAtInstall(db2, { leadId: 'L1', sourceId: 's' }, deps);
        ok('…with none open it still writes the one task', db2.writes.filter((w) => /^leads\/L1\/tasks\//.test(w[1])).length === 1 && out2.taskCreated === true, JSON.stringify(db2.writes));
      }
    }
  }

  console.log('\nCRM-009: + Add job keeps the stage on a type change');
  {
    const src = read('docs/pro/js/customer-jobs-add.js');
    const fn = lift(src, 'keepStageOnTypeChange');
    const ctx = {}; vm.createContext(ctx);
    vm.runInContext(fn + '\nthis.k = keepStageOnTypeChange;', ctx);
    const r1 = ctx.k('install_complete', ['new', 'contacted', 'install_complete', 'closed']);
    ok('a stage the new track has stays put', r1.value === 'install_complete' && r1.changed === false);
    const r2 = ctx.k('contract_signed', ['new', 'scheduled', 'service_complete']);
    ok('one it lacks goes to New and says so', r2.value === 'new' && r2.changed === true);
    ok('an untouched New stays New with no note', ctx.k('new', ['new', 'x']).changed === false);
    {
      // The sheet itself: pick a stage, change the type, read the select.
      const ids = { cjType: el('cjType', ''), cjStage: el('cjStage', 'new'), cjStageNote: el('cjStageNote'), cjAddForm: el('cjAddForm') };
      ids.cjStageNote.hidden = true;
      const ov = Object.assign(el('cjAddSheet'), { setAttribute() {}, querySelector: (q) => ids[q.replace('#', '')] || null });
      const doc = { createElement: () => ov, getElementById: () => null, body: { appendChild() {} } };
      const win = { document: doc, NBDJobs: { add: async () => {} }, _userClaims: { role: 'owner' },
        _leadPipelineFor: (l) => (l.jobType === 'service' ? ['new', 'scheduled', 'service_complete'] : ['new', 'contacted', 'contract_signed', 'install_complete', 'closed']) };
      const ctx = { window: win, document: doc, setTimeout: () => {} };
      vm.createContext(ctx);
      vm.runInContext(src, ctx);
      win.NBDCustomerJobs._openSheet({ id: 'L1', firstName: 'Pat', address: '1 Test St' }, () => {});
      ids.cjStage.value = 'install_complete';
      ids.cjType.value = 'cash'; ids.cjType.on.change();
      ok('the sheet keeps Install Complete when the type changes to Cash', ids.cjStage.value === 'install_complete' && ids.cjStageNote.hidden === true);
      ids.cjType.value = 'service'; ids.cjType.on.change();
      ok('…and a Service job (no such stage) goes to New with a note saying so', ids.cjStage.value === 'new' && ids.cjStageNote.hidden === false && /not a stage for this job type/.test(ids.cjStageNote.textContent));
    }
    const cp = read('docs/pro/js/crm-pipeline.js');
    ok('the board\'s type change still never writes the stage', !/stage\s*:/.test(lift(cp, 'changeLeadType').split('const leadRef')[1].split('catch')[0]));
  }

  console.log('\nCRM-012: export parity and the duplicate report');
  {
    const csvs = [];
    const lead = { id: 'L181', customerId: 'NBD-0181', firstName: 'B.M.', lastName: '', address: '1 Test St', stage: 'install_complete', activeJobId: 'j2' };
    const jobs = { L181: [{ id: 'j1', title: 'Roof repair', stage: 'closed', jobValue: 450, createdAt: 1 }, { id: 'j2', title: 'Gutters', stage: 'install_complete', createdAt: 2 }] };
    const other = { id: 'L9', customerId: 'NBD-0009', firstName: 'Pat', lastName: 'Test', address: '2 Test St', stage: 'new' };
    const win = { _leads: [lead, other], showToast: () => {}, document: {} };
    const jobsSrc = read('docs/pro/js/jobs-store.js');
    loadInto('docs/pro/js/jobs-store.js', win);
    const J = win.NBDJobs;
    const NBDJobs = { cardsFor: J.cardsFor, forLead: (id) => jobs[id] || [], loadedAt: () => 1 };
    win.NBDJobs = NBDJobs;
    void jobsSrc;
    const ctx = loadInto('docs/pro/js/data-export.js', win, {
      localStorage: { getItem: () => null },
      Blob: function (parts) { csvs.push(parts.join('')); },
      URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
      document: { createElement: () => ({ click() {}, setAttribute() {}, style: {} }), body: { appendChild() {}, removeChild() {} } },
    });
    void ctx;
    win.exportLeadsCsv();
    const csv = csvs[0] || '';
    const lines = csv.trim().split(/\r?\n/);
    // Board: what _expandJobCards would show.
    const boardCards = [lead, other].reduce((n, l) => n + NBDJobs.cardsFor(l, NBDJobs.forLead(l.id)).length, 0);
    ok('the export has one row per pipeline card (3 cards, 3 rows)', lines.length - 1 === boardCards && boardCards === 3, 'rows ' + (lines.length - 1) + ' cards ' + boardCards);
    ok('…both B.M. jobs are there, with their own stage', (csv.match(/B\.M\./g) || []).length === 2 && /closed/.test(csv) && /install_complete/.test(csv));
    ok('…and a Job column names each', /(^|,)"?Job"?$/.test(csv.split(/\r?\n/)[0].replace(/^\uFEFF/, '')) && /Roof repair/.test(csv) && /Gutters/.test(csv));
    win.NBDJobs = { cardsFor: J.cardsFor, forLead: () => [], loadedAt: () => 0 };
    csvs.length = 0; win.exportLeadsCsv();
    ok('before jobs load, one row per customer (as the board shows)', (csvs[0] || '').trim().split(/\r?\n/).length - 1 === 2);

    const R = require(path.join(ROOT, 'scripts/report-duplicate-customers.js'));
    const D = R.loadLeadDedup();
    const pairs = R.duplicatePairs([
      { id: 'a', customerId: 'NBD-0181', firstName: 'B.M.', lastName: '', address: '1 Test St, Cincinnati OH 45218', phone: '5135550100' },
      { id: 'b', firstName: 'B.M.', lastName: '', address: '1 Test St, Cincinnati OH 45218', phone: '5135550100' },
      { id: 'c', firstName: 'Zed', lastName: 'Other', address: '9 Elm St, Cincinnati OH 45202', phone: '5135550199' },
      { id: 'd', firstName: 'B.M.', lastName: '', address: '1 Test St, Cincinnati OH 45218', phone: '5135550100', deleted: true },
    ], D.findDuplicates);
    ok('the report lists the B.M. pair once, high, and skips the deleted copy', pairs.length === 1 && pairs[0].confidence === 'high' && pairs[0].a.nbd === 'NBD-0181');
    ok('…by NBD number, name and reason only (no phone or address)', !/5135550100|Test St/.test(JSON.stringify(pairs)));
    // Joe's list comes by customer ID at run time (public repo: no names in the file, Lincoln 2026-12-14).
    const opts = { neverDuplicate: R.idsFromArgv(['--never-duplicate=NBD-0901, m2'], 'never-duplicate'), doNotContact: R.idsFromArgv(['--do-not-contact=nbd-0903,h2'], 'do-not-contact') };
    const mm = R.duplicatePairs([
      { id: 'm1', customerId: 'NBD-0901', firstName: 'J.', lastName: 'Same', address: '3 Test St, Cincinnati OH 45202', phone: '5135550111' },
      { id: 'm2', firstName: 'J.', lastName: 'Same', address: '3 Test St, Cincinnati OH 45202', phone: '5135550111' },
      { id: 'm3', customerId: 'NBD-0902', firstName: 'Q.', lastName: 'Other', address: '3 Test St, Cincinnati OH 45202', phone: '5135550111' },
      { id: 'h1', customerId: 'NBD-0903', firstName: 'R.', lastName: 'Flag', address: '4 Test St, Cincinnati OH 45202', phone: '5135550122' },
      { id: 'h2', firstName: 'R.', lastName: 'Flag', address: '4 Test St, Cincinnati OH 45202', phone: '5135550122' },
      { id: 'f1', firstName: 'T.', lastName: 'Crm', address: '5 Test St, Cincinnati OH 45202', phone: '5135550133', doNotContact: true },
      { id: 'f2', firstName: 'T.', lastName: 'Crm', address: '5 Test St, Cincinnati OH 45202', phone: '5135550133' },
    ], D.findDuplicates, opts);
    ok('a never-duplicate customer (by NBD number or lead id) is never in a pair, even sharing a phone', mm.every((p) => ![p.a.leadId, p.b.leadId].some((id) => /^m[12]$/.test(id))) && mm.some((p) => p.a.leadId === 'h1'));
    ok('a do-not-contact customer (case-insensitive NBD number, or lead id) is flagged doNotContact', mm.some((p) => p.a.leadId === 'h1' && p.a.doNotContact === true && p.b.doNotContact === true));
    ok('the CRM\'s own doNotContact flag is honoured too, and only on that lead', mm.some((p) => p.a.leadId === 'f1' && p.a.doNotContact === true && !p.b.doNotContact));
    ok('no IDs given → nobody is left out or flagged', R.duplicatePairs([{ id: 'x1', firstName: 'A', lastName: 'B', phone: '5135550144' }, { id: 'x2', firstName: 'A', lastName: 'B', phone: '5135550144' }], D.findDuplicates).every((p) => !p.a.doNotContact));
    const FF = require('./lib/g1-fake-firestore-2026-12-14.js');
    const script = path.join(ROOT, 'scripts/report-duplicate-customers.js');
    const seed = { leads: [
      { id: 'a', data: { customerId: 'NBD-0181', firstName: 'B.M.', lastName: '', address: '1 Test St, Cincinnati OH 45218', phone: '5135550100', stage: 'closed' } },
      { id: 'b', data: { firstName: 'B.M.', lastName: '', address: '1 Test St, Cincinnati OH 45218', phone: '5135550100', stage: 'new' } },
      { id: 'h', data: { customerId: 'NBD-0903', firstName: 'R.', lastName: 'Flag', address: '4 Test St, Cincinnati OH 45202', phone: '5135550122', stage: 'closed' } },
    ] };
    for (const argv of [[], ['--json'], ['--apply'], ['--write']]) {
      const f = FF.make(seed);
      const logs = [];
      const r = await FF.runMain(script, f.db, logs, argv.concat(['--do-not-contact=NBD-0903']));
      ok('the report run ' + (argv[0] || 'plain') + ' reads, lists the pair and writes nothing', !r.error && f.writes.length === 0 && /NBD-0181/.test(logs.join('\n')) && !/5135550100|Test St/.test(logs.join('\n')),
        (r.error && r.error.message) + ' writes=' + JSON.stringify(f.writes));
      ok('…and its output carries the never-duplicate / do-not-contact notes and flags NBD-0903 do-not-contact', R.NOTES.every((n) => logs.join('\n').includes(n))
        && (argv[0] === '--json' ? /"doNotContact"[\s\S]*NBD-0903/.test(logs.join('\n')) : /DO NOT CONTACT\s+NBD-0903/.test(logs.join('\n'))));
    }
  }

  console.log('\nCRM-015: property intel never labels a guess as the county auditor');
  {
    const src = read('docs/pro/js/property-intel.js');
    const fn = lift(src, 'noParcelIntel');
    const nctx = {}; vm.createContext(nctx);
    vm.runInContext(fn + '\nthis.n = noParcelIntel;', nctx);
    const intel = nctx.n('https://wedge1.hcauditor.org/search/address/1/MAIN//1/10', 'Hamilton', { tract: '1234' }, { neighborhood: 'Madisonville' });
    ok('with no parcel record: no owner, roof age, sale or value', intel.ownerName === null && intel.roofAge === null && intel.lastSaleAmount === null && intel.marketValue === null && intel.yearBuilt === null);
    ok('…marked as no record, with no roof score', intel.dataSource === 'none' && intel.roofScore === null);
    ok('…keeps the free context and the county link to check by hand', intel.censusData.tract === '1234' && intel.neighborhood === 'Madisonville' && /hcauditor/.test(intel.auditorUrl));

    // The whole file, run: a Hamilton County address with no Regrid.
    async function lookup(withRegrid) {
      const urls = [], ai = [];
      const card = el('pi');
      const doc = { getElementById: (id) => (id === 'pi' ? card : null), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
        createElement: () => el('x'), body: { appendChild() {}, removeChild() {} } };
      const json = (j) => ({ ok: true, json: async () => j });
      const fetch = async (u) => {
        urls.push(String(u));
        if (/census\.gov/.test(u)) return json({ result: { addressMatches: [{ geographies: { 'Census Tracts': [{ NAME: 'Census Tract 52', GEOID: '39061005200' }], Counties: [{ GEOID: '39061', STATE: '39' }] } }] } });
        if (/nominatim/.test(u)) return json({ address: { neighbourhood: 'Madisonville' } });
        return json({});
      };
      const trap = (name) => new Proxy(function () {}, { get: (t, k) => { ai.push(name + '.' + String(k)); return trap(name); }, apply: () => { ai.push(name + '()'); return Promise.resolve({}); } });
      const win = { document: doc, fetch, showToast() {}, callClaude: trap('callClaude'), callClaudeProxy: trap('callClaudeProxy'), NBDAI: trap('NBDAI'), httpsCallable: trap('httpsCallable'),
        NBDIntegrations: withRegrid ? { status: async () => ({ configured: { regrid: true } }), lookupParcel: async () => ({ ok: false }) } : undefined };
      const ctx = { window: win, document: doc, fetch, console: { log() {}, warn() {}, error() {} }, AbortSignal, setTimeout, Promise, encodeURIComponent };
      vm.createContext(ctx);
      vm.runInContext(src, ctx, { filename: 'property-intel.js' });
      await win.fetchPropertyIntel({ address: { county: 'Hamilton County', house_number: '1', road: 'Main St', city: 'Cincinnati', state: 'Ohio', postcode: '45202' }, lat: '39.1', lon: '-84.4' }, 'pi');
      return { urls, ai, html: card.innerHTML, intel: win._lastIntel };
    }
    for (const withRegrid of [false, true]) {
      const r = await lookup(withRegrid);
      const label = withRegrid ? 'a Regrid miss' : 'no Regrid';
      ok(label + ': the lookup calls no AI (only the census and map lookups)', r.ai.length === 0 && r.urls.length === 2 && r.urls.every((u) => /census\.gov|nominatim\.openstreetmap\.org/.test(u)), JSON.stringify(r.ai) + ' ' + JSON.stringify(r.urls));
      ok(label + ': the card says no parcel record was found, names no auditor as its source, shows no score', /no parcel record found/.test(r.html) && !/Auditor/.test(r.html.replace(/hcauditor/g, '')) && r.intel && r.intel.dataSource === 'none' && !/>0<\/div>\s*<div[^>]*>\/ 100/.test(r.html));
      ok(label + ': no owner name or Roof Report on nothing; the county link stays', /Owner Unknown/.test(r.html) && !/data-pi-action="roofReport"/.test(r.html) && /hcauditor\.org/.test(r.html));
    }
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('FAILED:'); failures.forEach((f) => console.log('  - ' + f)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
