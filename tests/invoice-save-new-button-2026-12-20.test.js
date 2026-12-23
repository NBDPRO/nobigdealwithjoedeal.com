/**
 * tests/invoice-save-new-button-2026-12-20.test.js — Grok's Dec 20 QA, P0.
 *
 * "Saved invoice disappears after reload": an Invoice made from Documents and
 * saved with "Save to Customer" showed a green toast, and after a reload it was
 * in neither Invoices & Payments nor Generated Documents.
 *
 * Cause 1: opened from the dashboard, DocPreflight's submit built mergedData
 * with no lead id, so NBDDocGen.generate() (which files the document only when
 * it knows the lead: data.leadId, data.customer.id, else window._customerId,
 * set only on the customer page) filed nothing, and its "generated" toast was
 * green. Cause 2: Invoices & Payments lists invoice records (the `invoices`
 * collection); an Invoice document is paper under Documents, and the panel
 * had no way to start an invoice record.
 *
 * Every check here runs the real code (pre-flight, generator, panel, role gate).
 * Run: node tests/invoice-save-new-button-2026-12-20.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const H = require('./helpers/clause-v1-harness');

let passed = 0, failed = 0;
function ok(name, cond, d) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (d ? ' — ' + d : '')); } }

const LEAD = { firstName: 'Jane', lastName: 'Smith', address: '1 Elm St, Cincinnati, OH 45202', phone: '5135550100', email: 'jane@example.test', scopeOfWork: 'Gutters.' };
const LINE = [{ description: 'Gutters', qty: 1, unit: 'JOB', rate: 1200, unitPrice: 1200, total: 1200 }];

(async () => {
  console.log('DocPreflight hands the customer to the generator');
  {
    const DOCS = H.docs({});
    const w = DOCS.win;
    w._leadDoc = Object.assign({}, LEAD); w._currentLead = w._leadDoc; w._customerEstimates = [];
    delete w._customerId; // the dashboard: no customer page around the pre-flight
    let captured = null;
    w.NBDDocGen.generate = (t, d) => { captured = d; };
    Object.assign(w, { db: {}, doc: () => ({}), updateDoc: async () => {}, serverTimestamp: () => 'ts' });
    w.DocPreflight.open('invoice', 'lead_1');
    const st = w.DocPreflight._state;
    Object.assign(st.values, { totalPrice: 1200, subtotal: 1200, lineItems: LINE });
    if (st.open) { st.softAck = true; await w.DocPreflight.submit(); }
    ok('the generator is called', !!captured, JSON.stringify(DOCS.toasts));
    ok('…with the pre-flight customer as data.leadId', captured && captured.leadId === 'lead_1', captured && String(captured.leadId));
  }

  console.log('Save with no customer is not shown as a success');
  async function saveToast(type, data) {
    const DOCS = H.docs({});
    let cap = null;
    DOCS.win.NBDDocViewer = { open: (o) => { cap = o; return {}; } };
    await DOCS.win.NBDDocGen.generate(type, data);
    const before = DOCS.toasts.length;
    const res = cap && typeof cap.onSave === 'function' ? await cap.onSave() : null;
    return { res, toasts: DOCS.toasts.slice(before) };
  }
  {
    const r = await saveToast('invoice', { homeownerName: 'Jane', address: '1 Elm St', invoiceNumber: 'INV-1', totalAmount: '100', signers: [{ role: 'rep', label: 'Rep' }] });
    ok('the viewer is told nothing was filed', r.res && r.res.notSaved === true, JSON.stringify(r.res));
    ok('the rep sees "Not saved to a customer", as an error', r.toasts.length === 1 && r.toasts[0].kind === 'error' && r.toasts[0].m.indexOf('Not saved to a customer') !== -1, JSON.stringify(r.toasts));
  }

  console.log('Invoices & Payments has a + New invoice button');
  const UI = K.read('docs/pro/js/customer-tasks-ui.js');
  {
    // The real NBDCustomerInvoices.newInvoice over a spy pipeline.
    const pAt = UI.indexOf('async function _nbdInvoicePipeline(fnName) {');
    const oAt = UI.indexOf('window.NBDCustomerInvoices = {');
    const code = UI.slice(pAt, K.matchBrace(UI, UI.indexOf('{', pAt)) + 1) + '\n'
      + UI.slice(oAt, K.matchBrace(UI, UI.indexOf('{', oAt)) + 1) + ';';
    const calls = [];
    const win = {
      _customerId: 'L1', showToast() {},
      InvoicePipeline: { createInvoiceUI: async (id) => { calls.push(['create', id]); } },
      loadInvoices: async (id) => { calls.push(['reload', id]); },
    };
    const ctx = { window: win, console: { error() {}, warn() {} } };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    await win.NBDCustomerInvoices.newInvoice('L1');
    ok('+ New invoice opens the invoice form for this customer, then repaints the panel',
      JSON.stringify(calls) === JSON.stringify([['create', 'L1'], ['reload', 'L1']]), JSON.stringify(calls));
  }
  {
    // The real loadInvoices (the same slice crm-g1-invoice-panel runs), empty and with one invoice.
    const S0 = UI.indexOf('window.loadInvoices = async function');
    const S1 = UI.indexOf('\n};\n', S0);
    async function panel(invs) {
      const el = { innerHTML: '' };
      const ctx = {
        console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout,
        document: { getElementById: (id) => (id === 'invoiceList' ? el : { innerHTML: '' }), querySelector: () => null },
        window: {},
      };
      Object.assign(ctx.window, {
        auth: { currentUser: { uid: 'u1' } }, db: {}, _userClaims: {}, _customerId: 'L1',
        collection: () => ({}), query: () => ({}), where: () => ({}),
        getDocs: async () => ({ docs: invs.map((d) => ({ id: d.id, data: () => Object.assign({}, d) })) }),
        nbdTitleCount: () => {},
      });
      vm.createContext(ctx);
      vm.runInContext(UI.slice(S0, S1 + 3), ctx);
      await ctx.window.loadInvoices('L1');
      return K.parseTags(el.innerHTML);
    }
    const btn = (doc) => doc.$('button[data-action="NBDCustomerInvoices.newInvoice"]');
    const empty = await panel([]);
    ok('shown when the customer has no invoices', !!btn(empty) && btn(empty).attr('data-arg') === 'L1' && /\+ New invoice/.test(btn(empty).text));
    const one = await panel([{ id: 'I1', leadId: 'L1', invoiceNumber: 'INV-1', total: 500, amountPaid: 0, status: 'sent' }]);
    ok('shown above a list of invoices', !!btn(one) && one.all.indexOf(btn(one)) === 0, one.html.slice(0, 200));
  }
  {
    // role-gate.js, run: a viewer's hidden controls include the new button.
    const win = { document: { documentElement: { classList: { toggle() {}, contains() { return false; } }, appendChild() {} }, head: { appendChild() {} }, body: {}, getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), addEventListener() {} },
      showToast() {}, Date, setTimeout, clearTimeout, Object, Array, String, Promise, console };
    win.window = win;
    vm.createContext(win);
    vm.runInContext(K.read('docs/pro/js/role-gate.js'), win);
    const sel = win.NBDRole._hideSelectors;
    ok('a viewer cannot use it (role gate hides it)', sel.indexOf('[data-action="NBDCustomerInvoices.newInvoice"]') !== -1 && sel.indexOf('[data-action="NBDCustomerInvoices.recordPayment"]') !== -1);
  }
  // ?v= bumps: asset-version-consistency-2026-11-14.

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.log('  ✗ threw — ' + (e && e.stack)); process.exit(1); });
