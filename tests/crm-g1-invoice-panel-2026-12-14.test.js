#!/usr/bin/env node
/**
 * CRM-002, CRM-003, CRM-005 (2026-12-14): the customer page's Invoices &
 * Payments panel (customer-tasks-ui.js loadInvoices), run for real in a vm.
 *
 *   CRM-002  Blanford: a $3,500 PARTIAL invoice with $3,000 paid showed TOTAL
 *            OWED $0 (its stored balanceDue was 0). It owes $500.
 *   CRM-003  void hidden until asked for, drafts apart, sent counted.
 *   CRM-005  an invoice billed outside the CRM (Edit Info) lists here and
 *            counts in Total Owed while awaiting payment; a read that never
 *            settles ends in an error with Try again, not "Loading…" forever.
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

const UI = read('docs/pro/js/customer-tasks-ui.js');
const S0 = UI.indexOf('window.loadInvoices = async function');
const S1 = UI.indexOf('\n};\n', S0);

function stageInvoiceApi() {
  const win = {};
  const ctx = { window: win, document: { readyState: 'loading', addEventListener() {} }, console, setTimeout };
  vm.createContext(ctx);
  vm.runInContext(read('docs/pro/js/customer-stage-invoice.js'), ctx);
  return win.NBDCustomerStageInvoice;
}

function closePromptsApi() {
  const win = { document: {} };
  const ctx = { window: win, console };
  vm.createContext(ctx);
  vm.runInContext(read('docs/pro/js/job-close-prompts.js'), ctx);
  return win.NBDJobClosePrompts;
}
const JCP = closePromptsApi();

async function panel(invs, extra) {
  const el = { innerHTML: '' };
  const ctx = {
    console, setTimeout, clearTimeout,
    document: { getElementById: (id) => (id === 'invoiceList' ? el : { innerHTML: '' }), querySelector: () => null },
    window: {},
  };
  Object.assign(ctx.window, {
    auth: { currentUser: { uid: 'u1' } }, db: {}, _userClaims: {}, _customerId: 'L1',
    collection: () => ({}), query: () => ({}), where: () => ({}),
    getDocs: async () => ({ docs: invs.map((d) => ({ id: d.id, data: () => Object.assign({}, d) })) }),
    nbdTitleCount: () => {}, NBDJobClosePrompts: JCP,
  }, extra || {});
  if (typeof ctx.window._init === 'function') ctx.window._init(ctx.window);
  vm.createContext(ctx);
  let err = null;
  try { vm.runInContext(UI.slice(S0, S1 + 3), ctx); await ctx.window.loadInvoices('L1'); } catch (e) { err = e; }
  return { html: el.innerHTML, err, win: ctx.window };
}
const owed = (html) => { const m = /Total Owed<\/div>\s*<div class="summary-value">([^<]*)/.exec(html); return m ? m[1] : null; };
const paid = (html) => { const m = /Total Paid<\/div>\s*<div class="summary-value">([^<]*)/.exec(html); return m ? m[1] : null; };

(async () => {
  console.log('\nCRM-002: a part-paid invoice owes the rest');
  {
    const r = await panel([{ id: 'b', leadId: 'L1', status: 'partial', total: 3500, amountPaid: 3000, balanceDue: 0 }]);
    ok('Blanford 3500 / 3000 paid / stored balanceDue 0 → Total Owed $500.00', !r.err && owed(r.html) === '$500.00', (r.err && r.err.message) || owed(r.html));
    ok('…the row says $500.00 owed', /\$500\.00 owed/.test(r.html));
    ok('…Total Paid $3,000.00', paid(r.html) === '$3,000.00', paid(r.html));
    ok('…and the panel is not paid in full', r.win._nbdInvoicePanel && r.win._nbdInvoicePanel.paidInFull === false && r.win._nbdInvoicePanel.owedCents === 50000);
    const r2 = await panel([{ id: 'b', leadId: 'L1', status: 'partial', total: 3500, payments: [{ amount: 3000 }], balanceDue: 0 }]);
    ok('same with the $3,000 as a payment line → $500.00', owed(r2.html) === '$500.00', owed(r2.html));
    const r3 = await panel([{ id: 'b', leadId: 'L1', status: 'partial', total: 3500, amountPaid: 3000, balanceDue: 500 }]);
    ok('a correct stored balance still reads $500.00', owed(r3.html) === '$500.00');
    const r4 = await panel([{ id: 'p', leadId: 'L1', status: 'paid', total: 3500, amountPaid: 3500, balanceDue: 0 }]);
    ok('paid in full → $0.00 owed and paidInFull', owed(r4.html) === '$0.00' && r4.win._nbdInvoicePanel.paidInFull === true);
  }

  console.log('\nCRM-003: void, draft and sent');
  {
    const r = await panel([
      { id: 'b', leadId: 'L1', status: 'partial', total: 3500, amountPaid: 3000, balanceDue: 0 },
      { id: 'v', leadId: 'L1', status: 'void', total: 900, balanceDue: 900 },
      { id: 'd', leadId: 'L1', status: 'draft', total: 700, balanceDue: 700 },
      { id: 's', leadId: 'L1', status: 'sent', total: 200, balanceDue: 200 },
    ]);
    ok('owed = partial balance + sent ($500 + $200), not the void or the draft', owed(r.html) === '$700.00', owed(r.html));
    ok('the voided invoice is hidden behind "Show 1 voided invoice"', /Show 1 voided invoice/.test(r.html) && !/data-arg="v"/.test(r.html));
    ok('drafts show apart as "Drafts, not sent"', /Drafts, not sent<\/div>\s*<div class="summary-value">\$700\.00/.test(r.html));
  }

  console.log('\nCRM-005: billed outside the CRM');
  {
    const SI = stageInvoiceApi();
    ok('customer-stage-invoice.js exposes externalInvoicesFor', SI && typeof SI.externalInvoicesFor === 'function');
    const lead = { id: 'L1', externalInvoice: { number: 'QB-1042', date: '2026-12-01', amountCents: 125000 } };
    const r = await panel([], { _currentLead: lead, NBDCustomerStageInvoice: SI });
    ok('an outside invoice is listed with its own label', /data-external-invoice/.test(r.html) && /Billed outside the CRM/.test(r.html));
    ok('…awaiting payment, it counts in Total Owed', owed(r.html) === '$1,250.00', owed(r.html));
    ok('…and the empty state is not shown', !/No invoices yet/.test(r.html));
    const leadPaid = { id: 'L1', externalInvoice: { number: 'QB-1042', date: '2026-12-01', amountCents: 125000, status: 'paid' } };
    const rp = await panel([], { _currentLead: leadPaid, NBDCustomerStageInvoice: SI });
    ok('a paid outside invoice is listed but owes nothing', /data-external-invoice/.test(rp.html) && owed(rp.html) === '$0.00', owed(rp.html));
    const job = { id: 'j2', externalInvoice: { number: 'QB-1042', date: '2026-12-01', amountCents: 125000 } };
    const rd = await panel([], { _currentLead: lead, NBDCustomerStageInvoice: SI, NBDJobs: { forLead: () => [job] } });
    ok('the same outside invoice on the lead and its job lists once', (rd.html.match(/data-external-invoice/g) || []).length === 1);
    // Edit Info loads customer-stage-invoice.js lazily: the panel fetches it itself.
    let loaded = null;
    const rl = await panel([], {
      _currentLead: lead,
      _init: (w) => { w.ScriptLoader = { load: async (u) => { loaded = u; w.NBDCustomerStageInvoice = SI; } }; },
    });
    ok('the panel asks ScriptLoader for the helper when it is missing', loaded === '/pro/js/customer-stage-invoice.js?v=3', String(loaded));
    ok('…then lists the outside invoice', /data-external-invoice/.test(rl.html));
    ok('…the URL matches Edit Info\'s', read('docs/pro/js/customer-edit-modal.js').indexOf("'/pro/js/customer-stage-invoice.js?v=3'") !== -1);
    ok('normalizeInvoice keeps a paid status', SI.normalizeInvoice({ number: 'A1', amount: '10', status: 'paid' }).value.status === 'paid');
  }

  console.log('\nCRM-005: a read that never settles');
  {
    const r = await panel([], { getDocs: () => new Promise(() => {}), _nbdInvoiceTimeoutMs: 20 });
    ok('ends in an error state, not "Loading invoices…"', /data-inv-error/.test(r.html) && !/Loading invoices/.test(r.html), r.html.slice(0, 200));
    ok('…that says it took too long', /taking too long/i.test(r.html));
    ok('…with a Try again button that reloads this customer', /data-action="loadInvoices" data-arg="L1">Try again/.test(r.html));
    const r2 = await panel([], { getDocs: async () => { throw Object.assign(new Error('denied'), { code: 'permission-denied' }); } });
    ok('a failed read shows the error with Try again too', /data-inv-error/.test(r2.html) && /Try again/.test(r2.html));
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('FAILED:'); failures.forEach((f) => console.log('  - ' + f)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
