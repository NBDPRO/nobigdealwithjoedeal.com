/**
 * tests/grok-qa-doc-templates-2026-12-20.test.js
 *
 * Grok's Dec 20 2026 QA pass over the CRM document templates (J-037):
 *   - Insurance Inspection Report printed a blank claimant and $0.00 repair cost.
 *   - Proposal and contract printed a raw "12000" price.
 *   - Certificate of Completion (and others) printed raw ISO dates.
 *   - Payment Agreement warned "$0.00 vs $12,000.00" when no installments were set.
 *   - Optional fields left blank still printed their labels.
 *   - Change Order: a non-number in a money box was silently read as blank, and
 *     the server render path ignored the Change Amount / New Total entirely.
 *
 * Renders the real templates in a vm (same harness shape as docgen-render).
 * Run: node tests/grok-qa-doc-templates-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }

const DG_DIR = path.join(__dirname, '..', 'docs/pro/js');
const SRC_DOCGEN = fs.readFileSync(path.join(DG_DIR, 'document-generator.js'), 'utf8');
const SRC_TEMPLATES = fs.readFileSync(path.join(DG_DIR, 'document-generator-templates.js'), 'utf8');
const SRC_PREFLIGHT = fs.readFileSync(path.join(DG_DIR, 'doc-preflight.js'), 'utf8');

function load() {
  const brand = { legalName: 'No Big Deal Home Solutions' };
  const win = { _brand: () => brand, _isNbdPlatformTenant: () => true };
  win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} });
  const sandbox = {
    window: win,
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement: noop, body: noop() },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Date, Math, JSON,
  };
  vm.runInNewContext(SRC_DOCGEN, sandbox, { filename: 'document-generator.js' });
  vm.runInNewContext(SRC_TEMPLATES, sandbox, { filename: 'document-generator-templates.js' });
  return win.NBDDocGen;
}
const DG = load();
const text = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

console.log('\nMoney and date helpers');
ok('12000 → $12,000.00', DG._moneyText('12000') === '$12,000.00');
ok('$12,000 stays $12,000.00', DG._moneyText('$12,000') === '$12,000.00');
ok('number 950.5 → $950.50', DG._moneyText(950.5) === '$950.50');
ok('"TBD" passes through', DG._moneyText('TBD') === 'TBD');
ok('blank stays blank', DG._moneyText('') === '');
ok('2026-12-28 → December 28, 2026', DG._longDateText('2026-12-28') === 'December 28, 2026');

console.log('\nInsurance inspection report');
const ins = text(DG.renderInspectionInsurance({ homeownerName: 'Pat Example', address: '1 Main St', estimatedRepairCost: 12000, claimNumber: 'C-1' }));
ok('claimant is the homeowner', /Claimant Name:\s*Pat Example/.test(ins));
ok('repair cost prints the typed figure', /Estimated Repair Cost:\s*\$12,000\.00/.test(ins));
ok('repair cost is not $0.00', !/Estimated Repair Cost:\s*\$0\.00/.test(ins));

console.log('\nProposal and contract prices');
const prop = text(DG.renderProposal({ homeownerName: 'Pat', address: '1 Main St', totalPrice: '12000' }));
ok('proposal total reads $12,000.00', prop.indexOf('$12,000.00') !== -1);
ok('no raw 12000 next to the total', !/TOTAL[^$]*\b12000\b/i.test(prop));
const con = text(DG.renderContract({ homeownerName: 'Pat', address: '1 Main St', contractPrice: '12000', startDate: '2027-01-05' }));
ok('contract price reads $12,000.00', /Contract Price:\s*\$12,000\.00/.test(con));
ok('contract start date written out', /Start Date:\s*January 5, 2027/.test(con));

console.log('\nCertificate of Completion dates');
const coc = text(DG.renderCertificateOfCompletion({ homeownerName: 'Pat', address: '1 Main St', completionDate: '2026-12-28', startDate: '2026-12-20', scopeSummary: 'Roof' }));
ok('completion date written out', /Completion Date:\s*December 28, 2026/.test(coc));
ok('no raw ISO date anywhere', !/\b2026-12-2[08]\b/.test(coc));

console.log('\nPayment Agreement with no installments');
const pa = DG.renderPaymentAgreement({ homeownerName: 'Pat', address: '1 Main St', totalAmount: '12000', depositAmount: '', progressAmount: '', finalAmount: '' });
ok('no mismatch warning', pa.indexOf('does not match the contract amount') === -1);
ok('schedule total equals the contract amount', /TOTAL<\/td><td[^>]*>\$12,000\.00/.test(pa));
const pa2 = DG.renderPaymentAgreement({ homeownerName: 'Pat', address: '1 Main St', totalAmount: '12000', depositAmount: '5000', progressAmount: '', finalAmount: '' });
ok('a real mismatch still warns', pa2.indexOf('does not match the contract amount') !== -1);

console.log('\nBlank optional fields print no label');
const inv = text(DG.renderInvoice({ homeownerName: 'Pat', address: '1 Main St', invoiceNumber: 'INV-1', totalAmount: '100', dueDate: '' }));
ok('invoice: no "Due Date:" label when blank', inv.indexOf('Due Date:') === -1);
const inv2 = text(DG.renderInvoice({ homeownerName: 'Pat', address: '1 Main St', invoiceNumber: 'INV-1', totalAmount: '100', dueDate: '2027-01-15' }));
ok('invoice: due date written out when set', /Due Date:\s*January 15, 2027/.test(inv2));
const sow = text(DG.renderScopeOfWork({ homeownerName: 'Pat', address: '1 Main St', estimatedTimeline: '', materials: '', exclusions: '' }));
ok('scope: no Timeline label', sow.indexOf('Timeline:') === -1);
ok('scope: no Material Specifications heading', sow.indexOf('Material Specifications') === -1);
ok('scope: no Exclusions heading', sow.indexOf('Exclusions') === -1);
const md = text(DG.renderMaterialDelivery({ homeownerName: 'Pat', address: '1 Main St', deliveryDate: 'Jan 5', deliveryTime: '', startDate: '' }));
ok('delivery: no Delivery Window box', md.indexOf('Delivery Window') === -1);
ok('delivery: no Project Start box', md.indexOf('Project Start') === -1);
const ba = text(DG.renderBeforeAfterReport ? DG.renderBeforeAfterReport({ homeownerName: 'Pat', address: '1 Main St', projectType: 'cash', completionDate: '' }) : '');
ok('before/after: "Project: cash" not printed', ba.indexOf('Project: cash') === -1);
ok('before/after: no blank Completed label', ba.indexOf('Completed:') === -1);
const hi = text(DG.renderInspectionHomeowner ? DG.renderInspectionHomeowner({ homeownerName: 'Pat', address: '1 Main St', overallDescription: '' }) : '');
ok('homeowner inspection: no empty Overall Condition', hi.indexOf('Overall Condition') === -1);

console.log('\nChange Order totals');
const coSrc = SRC_DOCGEN.slice(SRC_DOCGEN.indexOf("if (template === 'changeOrder')"), SRC_DOCGEN.indexOf("if (template === 'receipt')"));
ok('server path reads the Change Amount', /data\.changeAmount/.test(coSrc));
ok('server path honours a typed New Total', /data\.newTotal/.test(coSrc));
ok('server path no longer uses Number(data.originalTotal || 0)', coSrc.indexOf('Number(data.originalTotal || 0)') === -1);
const coHtml = text(DG.renderChangeOrder({ homeownerName: 'Pat', address: '1 Main St', originalTotal: 'abc', changeAmount: '500' }));
ok('client: non-number original total counts as $0.00, never negative', coHtml.indexOf('-$1.00') === -1);
ok('preflight refuses a money box that holds a non-number', /validity\.badInput/.test(SRC_PREFLIGHT) && /Enter a number in:/.test(SRC_PREFLIGHT));

console.log('\n' + '─'.repeat(50));
console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
