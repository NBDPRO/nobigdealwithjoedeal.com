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
 * Run: node tests/invoice-save-new-button-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const PF = read('docs/pro/js/doc-preflight.js');
const DG = read('docs/pro/js/document-generator.js');
const CT = read('docs/pro/js/customer-tasks-ui.js');
const RG = read('docs/pro/js/role-gate.js');
const IP = read('docs/pro/js/invoice-pipeline.js');

console.log('DocPreflight hands the customer to the generator');
{
  const thread = PF.indexOf('if (state.customerId && !mergedData.leadId) mergedData.leadId = state.customerId;');
  const fire = PF.indexOf('window.NBDDocGen.generate(state.type, mergedData)');
  ok('mergedData.leadId is set from the preflight customer', thread > 0);
  ok('...before the generator is called', thread > 0 && fire > thread);
  ok('generate() files on data.leadId first', /const _leadIdEarly = data\.leadId \|\|/.test(DG));
}

console.log('Save with no customer is not shown as a success');
{
  const i = DG.indexOf('} else if (!attachedToLead) {');
  ok('a branch for "nothing was filed"', i > 0);
  const branch = i > 0 ? DG.slice(i, DG.indexOf('}', i + 30)) : '';
  ok('it says the document was not saved', /Not saved to a customer/.test(branch));
  ok('it is not a success toast', /'error'\)/.test(branch) && !/'success'/.test(branch));
  ok('an invoice saved to a customer points to + New invoice', /type === 'invoice'[\s\S]{0,400}\+ New invoice in Invoices & Payments/.test(DG));
}

console.log('Invoices & Payments has a + New invoice button');
{
  ok('NBDCustomerInvoices.newInvoice exists', /newInvoice: async function \(leadId\)/.test(CT));
  ok('it opens invoice-pipeline createInvoiceUI', /_nbdInvoicePipeline\('createInvoiceUI'\)[\s\S]{0,80}IP\.createInvoiceUI\(leadId\)/.test(CT));
  ok('it repaints the panel after', /IP\.createInvoiceUI\(leadId\);[\s\S]{0,120}window\.loadInvoices/.test(CT));
  ok('the button uses the action', /data-action="NBDCustomerInvoices\.newInvoice"/.test(CT));
  ok('shown when the customer has no invoices', /innerHTML = newInvBtn \+ recordBtn \+ linkBtn \+ '<div class="empty">/.test(CT));
  ok('shown above a list of invoices', /let html = newInvBtn \+ recordBtn \+ linkBtn;/.test(CT));
  ok('createInvoiceUI is exported by invoice-pipeline', /\n\s+createInvoiceUI,\n/.test(IP));
  ok('a viewer cannot use it (role gate)', /'NBDCustomerInvoices\.newInvoice'/.test(RG));
}

console.log('Cache versions moved with the code');
{
  ok('customer.html loads customer-tasks-ui v=69', /js\/customer-tasks-ui\.js\?v=69/.test(read('docs/pro/customer.html')));
  ok('script-loader loads doc-preflight v=32', /'js\/doc-preflight\.js\?v=32'/.test(read('docs/pro/js/script-loader.js')));
  ok('script-loader loads document-generator v=53', /'js\/document-generator\.js\?v=53'/.test(read('docs/pro/js/script-loader.js')));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
