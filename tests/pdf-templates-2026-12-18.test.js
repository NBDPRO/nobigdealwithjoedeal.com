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
  const saved = PT.sanitizeTemplateFields([box('a', 'text', { fill: 'homeowner_name' }), box('b', 'signature'), box('c', 'text', { fill: '' })]);
  ok('a fill is kept on a text box', saved[0].fill === 'homeowner_name' && saved[0].required === false);
  ok('a signer field carries no fill', !('fill' in saved[1]) && saved[1].required === true);
  ok('an empty fill is dropped', !('fill' in saved[2]));
  let threw = '';
  try { PT.sanitizeTemplateFields([box('x', 'signature', { fill: 'homeowner_name' })]); } catch (e) { threw = e.message; }
  ok('a fill on a signature box is refused', /text box/.test(threw), threw);
  threw = '';
  try { PT.sanitizeTemplateFields([box('x', 'text', { fill: 'card_number' })]); } catch (e) { threw = e.message; }
  ok('an unknown fill is refused', /Unknown fill/.test(threw), threw);
  threw = '';
  try { PT.sanitizeTemplateFields([box('x', 'text', { fill: 'customer_name' })]); } catch (e) { threw = e.message; }
  ok('the old record-name fill is gone (the record can be a property manager)', /Unknown fill/.test(threw), threw);
  ok('a long signature line is unusable', PT.cleanSignatory('x'.repeat(121)) === '' && PT.cleanSignatory('  by  Test Signer,  Managing Member ') === 'by Test Signer, Managing Member');

  console.log('FILL PLAN');
  const lead = { firstName: 'Pat', lastName: 'Example', address: '100 Test Rd', city: 'Sampletown', state: 'OH', zip: '00000' };
  const tpl = {
    signatory: 'by Test Signer, Managing Member',
    fields: [
      box('n', 'text', { fill: 'homeowner_name' }), box('a', 'text', { fill: 'property_address', y: 570 }),
      box('d', 'text', { fill: 'today', y: 540 }), box('k', 'text', { fill: 'contractor_signatory', y: 510 }),
      box('co', 'text', { fill: 'company_name', y: 480 }),
      box('s', 'signature', { y: 300, h: 40 }), box('sd', 'date', { y: 260 }),
    ],
  };
  const typed = PT.readEntries({ homeownerName: 'Robin Sample' }).values;
  const plan = PT.planFill(tpl, lead, { companyName: 'Sample Roofing LLC', nowMs: Date.UTC(2026, 0, 15, 17), timeZone: 'America/New_York', typed });
  ok('the homeowner is the typed name', plan.values.n.text === 'Robin Sample', plan.values.n.text);
  const untyped = PT.planFill(tpl, lead, { companyName: 'Sample Roofing LLC' });
  ok('…and is never taken from the record\'s name', untyped.missing.includes('homeowner_name') && !untyped.values.n);
  const other = PT.planFill(tpl, lead, { companyName: 'Sample Roofing LLC', typed: PT.readEntries({ homeownerName: 'Robin Sample', propertyAddress: '200 Other Ln, Elsewhere, KY 00000' }).values });
  ok('a typed address wins over the record\'s', other.values.a.text === '200 Other Ln, Elsewhere, KY 00000', other.values.a.text);
  ok('the address is joined with city, state and zip', plan.values.a.text === '100 Test Rd, Sampletown, OH 00000', plan.values.a.text);
  ok('today is written out', plan.values.d.text === 'January 15, 2026', plan.values.d.text);
  ok('the contractor line is the template\'s own words', plan.values.k.text === 'by Test Signer, Managing Member');
  ok('the company name comes from the company profile', plan.values.co.text === 'Sample Roofing LLC');
  ok('signature and date are left for the customer', plan.signerFields.map((f) => f.id).join() === 's,sd' && plan.signerFields.every((f) => !('fill' in f)));
  ok('nothing missing', plan.missing.length === 0);
  ok('a one-line address is not doubled', PT.propertyAddress({ address: '100 Test Rd, Sampletown, OH 00000', city: 'Sampletown', state: 'OH' }) === '100 Test Rd, Sampletown, OH 00000');
  const blank = PT.planFill(Object.assign({}, tpl, { signatory: '' }), {}, {});
  ok('a blank fill is reported, never shipped empty', blank.missing.includes('contractor_signatory') && blank.missing.includes('homeowner_name') && !blank.values.k, blank.missing.join());
  ok('…in plain words', /contractor signature line/.test(PT.describeMissing(blank.missing)));

  console.log('TYPED ENTRIES');
  ok('dollars become cents', PT.parseDollars('$7,996.74') === 799674 && PT.parseDollars('125') === 12500 && PT.parseDollars('0.5') === 50);
  ok('blank money is null, bad money is NaN', PT.parseDollars('  ') === null && PT.parseDollars(undefined) === null
    && Number.isNaN(PT.parseDollars('12.345')) && Number.isNaN(PT.parseDollars('-5')) && Number.isNaN(PT.parseDollars('ten')) && Number.isNaN(PT.parseDollars('99999999999')));
  ok('cents print as dollars', PT.formatCents(799674) === '$7,996.74' && PT.formatCents(5) === '$0.05' && PT.formatCents(100000000) === '$1,000,000.00');
  let r = PT.readEntries({ contractPrice: '10,000', downPayment: '2500.50' });
  ok('a blank balance is the price less the down payment', !r.error && r.values.balance_due === '$7,499.50' && r.values.contract_price === '$10,000.00' && r.values.down_payment === '$2,500.50', JSON.stringify(r));
  r = PT.readEntries({ contractPrice: '10000', downPayment: '2500', balanceDue: '7500' });
  ok('a typed balance that adds up is kept', !r.error && r.values.balance_due === '$7,500.00');
  r = PT.readEntries({ contractPrice: '10000', downPayment: '2500', balanceDue: '7000' });
  ok('a balance that does not add up is refused', r.error === 'The balance due is not the contract price less the down payment.', r.error);
  r = PT.readEntries({ contractPrice: '1000', downPayment: '2000' });
  ok('a down payment over the price is refused', r.error === 'The down payment is more than the contract price.', r.error);
  r = PT.readEntries({ contractPrice: 'abc' });
  ok('a price that is not money is refused in plain words', r.error === 'Contract price is not an amount of money.', r.error);
  r = PT.readEntries({ homeownerName: '  Robin   Sample ', signerName: 'Casey Tester', signerRole: 'Property manager' });
  ok('names and role are trimmed and kept apart', r.values.homeowner_name === 'Robin Sample' && r.values.signer_name === 'Casey Tester' && r.values.signer_role === 'Property manager');
  ok('nothing typed, nothing filled', JSON.stringify(PT.readEntries(undefined).values) === '{}' && PT.readEntries(undefined).error === '');
  r = PT.readEntries({ supplements: 'Line one.\r\nLine two.' });
  ok('the supplements paragraph keeps its line breaks', r.values.supplements === 'Line one.\nLine two.');
  ok('a supplements paragraph over 3,000 characters is refused', PT.readEntries({ supplements: 'x'.repeat(3001) }).error === 'The supplements paragraph is too long (3,000 characters at most).');
  let who = PT.signerOf(PT.readEntries({ homeownerName: 'Robin Sample', signerName: 'Casey Tester', signerRole: 'Property manager' }).values);
  ok('the copy is made out to the typed signer, with their role', who.name === 'Casey Tester' && who.role === 'Property manager');
  who = PT.signerOf(PT.readEntries({ homeownerName: 'Robin Sample' }).values);
  ok('…or to the homeowner when no other signer is typed', who.name === 'Robin Sample' && who.role === null);
  ok('…and to nobody when neither is typed (the fill then refuses)', PT.signerOf(PT.readEntries({}).values).name === '');
  ok('the fill form asks only for the fills a template uses', PT.fillsUsed(tpl.fields).join() === 'homeowner_name,property_address,today,company_name,contractor_signatory'
    && PT.fillsUsed([box('m', 'text', { fill: 'contract_price' }), box('s', 'signature')]).join() === 'contract_price');

  console.log('SUPPLEMENTS PARAGRAPH');
  const pdoc = await PDFDocument.create();
  const { StandardFonts } = require(path.join(FN, 'node_modules', 'pdf-lib'));
  const helv = await pdoc.embedFont(StandardFonts.Helvetica);
  const widthOf = (l, size) => helv.widthOfTextAtSize(l, size);
  const para = 'Any work the insurance company approves later is added at the approved price, in writing, before it is done. '.repeat(3).trim();
  const lay = PT.layoutParagraph(para, 400, 80, widthOf, 10);
  ok('a paragraph wraps inside its box', lay && lay.lines.length > 1 && lay.lines.every((l) => widthOf(l, lay.size) <= 400) && lay.lines.length * lay.size * 1.2 <= 80, JSON.stringify(lay));
  ok('…keeping every word in order', lay && lay.lines.join(' ') === para);
  const small = PT.layoutParagraph(para, 400, 40, widthOf, 10);
  ok('a tighter box shrinks the type instead of cutting words', small && small.size < lay.size && small.lines.join(' ') === para, JSON.stringify(small && small.size));
  ok('a paragraph that cannot fit is refused, not cut off', PT.layoutParagraph(para.repeat(10), 200, 20, widthOf, 10) === null);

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

  console.log('CARD FEE ADDENDUM');
  const calls = [];
  const fakeDE = {
    clauseContextFor: (kyLaw, l, est) => { calls.push('ctx'); return { state: l.state, paymentSource: 'retail' }; },
    isNbdTenant: (k) => k === 'nbd-tenant',
  };
  const fakeCFT = (pct) => ({
    addendumPct: (prof, key, ctx, isNbd) => { calls.push('pct:' + key); return isNbd(key) ? pct : 0; },
    appendAddendum: async (b, p, ctx, safe) => {
      calls.push('append:' + p + ':' + ctx.state + ':' + (typeof safe));
      return { bytes: Buffer.concat([b, Buffer.from('+page')]), field: { id: 'card_fee_initials', type: 'initials', required: true }, cardFeeTerms: { pct: p, source: 'addendum' } };
    },
  });
  const base = Buffer.from('pdf');
  const safeFn = (s) => s;
  let res = await PT.withCardFeeAddendum(base, { CFT: null, DE: fakeDE, lead, profile: {}, tenantKey: 'nbd-tenant', winAnsiSafe: safeFn });
  ok('no card fee module yet: the copy is unchanged and carries no fee stamp', res.bytes === base && res.addendum === null && calls.length === 0);
  res = await PT.withCardFeeAddendum(base, { CFT: fakeCFT(3), DE: fakeDE, lead, profile: {}, tenantKey: 'nbd-tenant', winAnsiSafe: safeFn });
  ok('a job that gets the fee: one page added, with the initials box and the fee stamp', res.bytes.toString() === 'pdf+page' && res.addendum.field.type === 'initials' && res.addendum.field.required === true && res.addendum.cardFeeTerms.pct === 3
    && calls.join() === 'ctx,pct:nbd-tenant,append:3:OH:function', calls.join());
  calls.length = 0;
  res = await PT.withCardFeeAddendum(base, { CFT: fakeCFT(3), DE: fakeDE, lead, profile: {}, tenantKey: 'other-tenant', winAnsiSafe: safeFn });
  ok('another company, or a job the fee rules skip: no page, no stamp', res.bytes === base && res.addendum === null && !calls.some((c) => c.indexOf('append') === 0));

  console.log('WIRING');
  const SRC = fs.readFileSync(path.join(FN, 'pdf-templates.js'), 'utf8');
  ok('the filled copy is saved with no email address', /signerEmail: null/.test(SRC));
  ok('nothing in the template server sends mail or texts', !/emailLink|mintSignerLink|sendEmail|twilio|resend/i.test(SRC.replace(/sendEmail:false/g, '')));
  const IDX = fs.readFileSync(path.join(FN, 'index.js'), 'utf8');
  ok('the callables are exported', /require\('\.\/pdf-templates'\)/.test(IDX));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
