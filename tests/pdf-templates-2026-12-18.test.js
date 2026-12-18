/**
 * tests/pdf-templates-2026-12-18.test.js — uploaded PDF templates: a
 * company's own contract PDF as a template, and one customer's filled copy.
 * Fake data only. Needs functions/ deps (pdf-lib).
 * Run: node tests/pdf-templates-2026-12-18.test.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const FN = path.join(__dirname, '..', 'functions');
const PT = require(path.join(FN, 'pdf-template-logic.js'));
const { stampPdf, validateFields } = require(path.join(FN, 'esign-stamp.js'));
const { PDFDocument } = require(path.join(FN, 'node_modules', 'pdf-lib'));
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const box = (id, type, extra) => Object.assign({ id, type, page: 0, x: 72, y: 600, w: 220, h: 20, required: true, label: '', role: 'signer' }, extra || {});

(async () => {
  console.log('TEMPLATE PATHS');
  ok('own template path is accepted', PT.isOwnTemplatePath('doc-templates/u1/tplABC123/template.pdf', 'u1', 'tplABC123'));
  ok('another rep\'s path is refused', !PT.isOwnTemplatePath('doc-templates/u2/tplABC123/template.pdf', 'u1', 'tplABC123'));
  ok('a traversal is refused', !PT.isOwnTemplatePath('doc-templates/u1/../u2/template.pdf', 'u1', 'tplABC123'));
  ok('an e-sign path is not a template path', !PT.isOwnTemplatePath('esign/u1/lead/tplABC123/source.pdf', 'u1', 'tplABC123'));

  console.log('SAVED LAYOUT');
  const saved = PT.sanitizeTemplateFields([box('a', 'text', { fill: 'customer_name' }), box('b', 'signature'), box('c', 'text', { fill: '' })]);
  ok('a fill is kept on a text box', saved[0].fill === 'customer_name' && saved[0].required === false);
  ok('a signer field carries no fill', !('fill' in saved[1]) && saved[1].required === true);
  ok('an empty fill is dropped', !('fill' in saved[2]));
  let threw = '';
  try { PT.sanitizeTemplateFields([box('x', 'signature', { fill: 'customer_name' })]); } catch (e) { threw = e.message; }
  ok('a fill on a signature box is refused', /text box/.test(threw), threw);
  threw = '';
  try { PT.sanitizeTemplateFields([box('x', 'text', { fill: 'card_number' })]); } catch (e) { threw = e.message; }
  ok('an unknown fill is refused', /Unknown fill/.test(threw), threw);
  ok('a long signature line is unusable', PT.cleanSignatory('x'.repeat(121)) === '' && PT.cleanSignatory('  by  Test Signer,  Managing Member ') === 'by Test Signer, Managing Member');

  console.log('FILL PLAN');
  const lead = { firstName: 'Pat', lastName: 'Example', address: '100 Test Rd', city: 'Sampletown', state: 'OH', zip: '00000' };
  const tpl = {
    signatory: 'by Test Signer, Managing Member',
    fields: [
      box('n', 'text', { fill: 'customer_name' }), box('a', 'text', { fill: 'property_address', y: 570 }),
      box('d', 'text', { fill: 'today', y: 540 }), box('k', 'text', { fill: 'contractor_signatory', y: 510 }),
      box('co', 'text', { fill: 'company_name', y: 480 }),
      box('s', 'signature', { y: 300, h: 40 }), box('sd', 'date', { y: 260 }),
    ],
  };
  const plan = PT.planFill(tpl, lead, { companyName: 'Sample Roofing LLC', nowMs: Date.UTC(2026, 0, 15, 17), timeZone: 'America/New_York' });
  ok('customer name comes from the record', plan.values.n.text === 'Pat Example');
  ok('the address is joined with city, state and zip', plan.values.a.text === '100 Test Rd, Sampletown, OH 00000', plan.values.a.text);
  ok('today is written out', plan.values.d.text === 'January 15, 2026', plan.values.d.text);
  ok('the contractor line is the template\'s own words', plan.values.k.text === 'by Test Signer, Managing Member');
  ok('the company name comes from the company profile', plan.values.co.text === 'Sample Roofing LLC');
  ok('signature and date are left for the customer', plan.signerFields.map((f) => f.id).join() === 's,sd' && plan.signerFields.every((f) => !('fill' in f)));
  ok('nothing missing', plan.missing.length === 0);
  ok('a one-line address is not doubled', PT.propertyAddress({ address: '100 Test Rd, Sampletown, OH 00000', city: 'Sampletown', state: 'OH' }) === '100 Test Rd, Sampletown, OH 00000');
  const blank = PT.planFill(Object.assign({}, tpl, { signatory: '' }), {}, {});
  ok('a blank fill is reported, never shipped empty', blank.missing.includes('contractor_signatory') && blank.missing.includes('customer_name') && !blank.values.k, blank.missing.join());
  ok('…in plain words', /contractor signature line/.test(PT.describeMissing(blank.missing)));

  console.log('FILLED COPY');
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]); doc.addPage([612, 792]);
  const src = await doc.save();
  validateFields(tpl.fields, 2);
  const out = await stampPdf(src, plan.filled, plan.values);
  const back = await PDFDocument.load(out.bytes);
  ok('the copy keeps every page', back.getPageCount() === 2);
  ok('the copy is a new PDF, not the template', Buffer.compare(Buffer.from(src), Buffer.from(out.bytes)) !== 0 && out.bytes.length > src.length);
  ok('no filled field was left blank', out.missingRequired.length === 0);

  console.log('WIRING');
  const SRC = fs.readFileSync(path.join(FN, 'pdf-templates.js'), 'utf8');
  ok('the filled copy is saved with no email address', /signerEmail: null/.test(SRC));
  ok('nothing in the template server sends mail or texts', !/emailLink|mintSignerLink|sendEmail|twilio|resend/i.test(SRC.replace(/sendEmail:false/g, '')));
  const IDX = fs.readFileSync(path.join(FN, 'index.js'), 'utf8');
  ok('the callables are exported', /require\('\.\/pdf-templates'\)/.test(IDX));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
