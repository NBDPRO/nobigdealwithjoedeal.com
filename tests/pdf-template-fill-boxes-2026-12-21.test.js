/**
 * tests/pdf-template-fill-boxes-2026-12-21.test.js — a PDF template's own
 * named boxes (a line, a paragraph or an amount typed per copy, or a box
 * ticked per copy) and a co-owner who signs their own boxes after the first
 * signer. Fake data only. Needs functions/ deps (pdf-lib).
 * Run: node tests/pdf-template-fill-boxes-2026-12-21.test.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const FN = path.join(__dirname, '..', 'functions');
const PT = require(path.join(FN, 'pdf-template-logic.js'));
const ESL = require(path.join(FN, 'esign-logic.js'));
const { stampPdf, validateFields } = require(path.join(FN, 'esign-stamp.js'));
const { PDFDocument } = require(path.join(FN, 'node_modules', 'pdf-lib'));
const { parseTags } = require('./lib/src-kit');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const box = (id, type, extra) => Object.assign({ id, type, page: 0, x: 72, y: 600, w: 220, h: 20, required: true, label: '', role: 'signer' }, extra || {});
const throws = (fn) => { try { fn(); return ''; } catch (e) { return e.message || 'threw'; } };

(async () => {
  console.log('SAVED LAYOUT');
  const saved = PT.sanitizeTemplateFields([
    box('scope', 'text', { fill: 'custom_paragraph', label: '  Scope   of work ', required: true, h: 80 }),
    box('deck', 'text', { fill: 'custom_money', label: 'Decking per sheet', required: false, y: 560 }),
    box('dep', 'checkbox', { fill: 'rep_check', label: 'Deposit', required: true, w: 12, h: 12, y: 520 }),
    box('co', 'text', { fill: 'cosigner_name', y: 480 }),
    box('s2', 'signature', { role: 'signer2', y: 200, h: 40 }),
  ]);
  ok('a typed box keeps its name, trimmed', saved[0].label === 'Scope of work');
  ok('a typed box keeps REQ or OPT as the rep set it', saved[0].required === true && saved[1].required === false);
  ok('a ticked box is never required', saved[2].required === false && saved[2].fill === 'rep_check');
  ok('a co-owner signature box keeps its signer', saved[4].role === 'signer2' && !('fill' in saved[4]));
  ok('a filled box always belongs to the first signer', PT.sanitizeTemplateFields([box('n', 'text', { fill: 'homeowner_name', role: 'signer2' })])[0].role === 'signer');
  ok('a typed box needs a name', /name/.test(throws(() => PT.sanitizeTemplateFields([box('x', 'text', { fill: 'custom_text' })]))));
  ok('a ticked box must be a checkbox', /checkbox/.test(throws(() => PT.sanitizeTemplateFields([box('x', 'text', { fill: 'rep_check', label: 'Deposit' })]))));
  ok('a typed box must be a text box', /text box/.test(throws(() => PT.sanitizeTemplateFields([box('x', 'checkbox', { fill: 'custom_text', label: 'Scope' })]))));
  ok('a box for anyone but the homeowner or co-owner is refused', /co-owner/.test(throws(() => PT.sanitizeTemplateFields([box('x', 'signature', { role: 'witness' })]))));
  const many = Array.from({ length: 81 }, (_, i) => box('b' + i, 'text', { fill: 'custom_text', label: 'Box ' + i }));
  ok('a template has at most 80 typed and ticked boxes', /80/.test(throws(() => PT.sanitizeTemplateFields(many))));

  console.log('TYPED AND TICKED VALUES');
  let r = PT.readCustom(saved, { scope: 'Tear off and replace.\r\nNew drip edge.', deck: '95', dep: true, nope: 'ignored' });
  ok('a paragraph is kept with its line breaks', r.values.scope.text === 'Tear off and replace.\nNew drip edge.');
  ok('an amount is written as money', r.values.deck.text === '$95.00', r.values.deck && r.values.deck.text);
  ok('a ticked box is ticked', r.values.dep.checked === true);
  ok('a box the template does not have is ignored', !('nope' in r.values) && r.error === '' && r.missing.length === 0);
  r = PT.readCustom(saved, { scope: 'Work.', dep: false });
  ok('an unticked box stays empty', !('dep' in r.values));
  ok('an optional box left blank is not missing', !('deck' in r.values) && r.missing.length === 0);
  r = PT.readCustom(saved, {});
  ok('a required box left blank is named as missing', r.missing.join() === 'Scope of work');
  ok('…and the refusal names it', PT.describeMissing([], r.missing) === 'Fill in Scope of work before making a copy.');
  ok('an amount that is not money is refused by name', PT.readCustom(saved, { scope: 'x', deck: 'about 90' }).error === 'Decking per sheet is not an amount of money.');
  ok('a paragraph over 3,000 characters is refused by name', /Scope of work is too long/.test(PT.readCustom(saved, { scope: 'x'.repeat(3001) }).error));
  ok('nothing sent, nothing filled', JSON.stringify(PT.readCustom(saved, undefined).values) === '{}');

  console.log('FILL PLAN');
  const lead = { address: '100 Test Rd', city: 'Sampletown', state: 'OH', zip: '00000' };
  const tpl = {
    fields: PT.sanitizeTemplateFields([
      box('n', 'text', { fill: 'homeowner_name', y: 700 }),
      box('scope', 'text', { fill: 'custom_paragraph', label: 'Scope of work', required: true, y: 600, h: 80 }),
      box('deck', 'text', { fill: 'custom_money', label: 'Decking per sheet', required: false, y: 560 }),
      box('dep', 'checkbox', { fill: 'rep_check', label: 'Deposit', w: 12, h: 12, y: 520 }),
      box('mil', 'checkbox', { fill: 'rep_check', label: 'Milestones', w: 12, h: 12, y: 500 }),
      box('co', 'text', { fill: 'cosigner_name', y: 480 }),
      box('s1', 'signature', { y: 300, h: 40 }), box('d1', 'date', { y: 260 }),
      box('s2', 'signature', { role: 'signer2', y: 200, h: 40 }), box('d2', 'date', { role: 'signer2', y: 160 }),
    ]),
  };
  const one = PT.readEntries({ homeownerName: 'Robin Sample' }).values;
  const custom = PT.readCustom(tpl.fields, { scope: 'Replace the roof.', dep: true }).values;
  let plan = PT.planFill(tpl, lead, { companyName: 'Sample Roofing LLC', typed: one, custom });
  ok('typed and ticked boxes are filled', plan.values.scope.text === 'Replace the roof.' && plan.values.dep.checked === true);
  ok('a blank optional box and an unticked box are left off the copy', !plan.values.deck && !plan.values.mil && !plan.filled.some((f) => f.id === 'mil'));
  ok('no co-owner typed: the co-owner name box is not missing', plan.missing.length === 0, plan.missing.join());
  ok('…and the co-owner\'s boxes are left off, so one person signs', plan.secondSigner === false && plan.signerFields.map((f) => f.id).join() === 's1,d1');
  ok('…one signer', PT.signersOf(one, plan.secondSigner).length === 1);
  const two = PT.readEntries({ homeownerName: 'Robin Sample', cosignerName: 'Casey Sample' }).values;
  plan = PT.planFill(tpl, lead, { companyName: 'Sample Roofing LLC', typed: two, custom });
  ok('a co-owner typed: their name is printed', plan.values.co.text === 'Casey Sample');
  ok('…and they sign their own boxes', plan.secondSigner === true && plan.signerFields.map((f) => f.id).join() === 's1,d1,s2,d2');
  const signers = ESL.sanitizeSignerInput(PT.signersOf(two, true), { requireEmail: false });
  ok('…as the second of two signers', signers.length === 2 && signers[0].id === 'signer' && signers[0].name === 'Robin Sample' && signers[1].id === 'signer2' && signers[1].name === 'Casey Sample');
  ok('…each with a box to sign', ESL.validateSignerLayout({ fields: plan.signerFields, signers }) === true);
  ok('…and each sees only their own boxes', ESL.fieldsForSigner({ fields: plan.signerFields, signers }, 'signer2').map((f) => f.id).join() === 's2,d2'
    && ESL.fieldsForSigner({ fields: plan.signerFields, signers }, 'signer').map((f) => f.id).join() === 's1,d1');
  const noCoBoxes = { fields: tpl.fields.filter((f) => f.role !== 'signer2') };
  plan = PT.planFill(noCoBoxes, lead, { companyName: 'Sample Roofing LLC', typed: two, custom });
  ok('a template with no co-owner boxes: the name prints and one person signs', plan.secondSigner === false && plan.values.co.text === 'Casey Sample');

  console.log('FILL FORM');
  ok('the fill form lists the named boxes top to bottom', PT.customBoxes(tpl.fields).map((c) => c.label).join('|') === 'Scope of work|Decking per sheet|Deposit|Milestones');
  ok('…with what each one is and whether it is required', JSON.stringify(PT.customBoxes(tpl.fields)[0]) === JSON.stringify({ id: 'scope', label: 'Scope of work', fill: 'custom_paragraph', required: true }));
  ok('a template with co-owner boxes asks for a co-owner', PT.hasSecondSigner(tpl.fields) && !PT.hasSecondSigner(noCoBoxes.fields));

  console.log('FILLED COPY');
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const src = await doc.save();
  plan = PT.planFill(tpl, lead, { companyName: 'Sample Roofing LLC', typed: two, custom: PT.readCustom(tpl.fields, { scope: 'x', deck: '$1,200', dep: true }).values });
  validateFields(tpl.fields, 1);
  const lines = plan.filled.filter((f) => !PT.PARAGRAPH_FILLS.includes(f.fill));
  const out = await stampPdf(src, lines, plan.values);
  ok('the ticked box and the typed amount stamp onto the copy', out.missingRequired.length === 0 && out.bytes.length > src.length && lines.some((f) => f.id === 'dep') && plan.values.deck.text === '$1,200.00');
  ok('the paragraph box is drawn by the paragraph writer', PT.PARAGRAPH_FILLS.includes('custom_paragraph'));

  console.log('AMOUNTS WITHOUT THEIR OWN "$" (2026-12-22)');
  const money = PT.sanitizeTemplateFields([
    box('price', 'text', { fill: 'contract_price', noSymbol: true }),
    box('deck', 'text', { fill: 'custom_money', label: 'Decking per sheet', noSymbol: true, y: 560 }),
    box('rec', 'text', { fill: 'custom_money', label: 'Recommendation price', y: 540 }),
    box('who', 'text', { fill: 'homeowner_name', noSymbol: true, y: 520 }),
  ]);
  ok('an amount box keeps its no-$ choice', money[0].noSymbol === true && money[1].noSymbol === true);
  ok('an amount box left alone prints "$" as before', !('noSymbol' in money[2]));
  ok('the choice is dropped on a box that is not an amount', !('noSymbol' in money[3]));
  const mPlan = PT.planFill({ fields: money }, lead, {
    typed: PT.readEntries({ homeownerName: 'Robin Sample', contractPrice: '12,000' }).values,
    custom: PT.readCustom(money, { deck: '95', rec: '1200' }).values,
  });
  ok('the contract price prints without its "$"', mPlan.values.price.text === '12,000.00', mPlan.values.price.text);
  ok('a typed amount prints without its "$"', mPlan.values.deck.text === '95.00', mPlan.values.deck.text);
  ok('an amount box without the choice still prints "$"', mPlan.values.rec.text === '$1,200.00', mPlan.values.rec.text);
  ok('a name is untouched', mPlan.values.who.text === 'Robin Sample');

  console.log('WIRING');
  const SRC = fs.readFileSync(path.join(FN, 'pdf-templates.js'), 'utf8');
  ok('the server reads the named boxes against the template\'s own fields', /PT\.readCustom\(t\.fields, entries\.custom\)/.test(SRC));
  ok('a ticked box reaches the stamp as ticked, not as text', /checked === true \? \{ checked: true \}/.test(SRC));
  ok('two signers are checked before the copy is saved', /ESL\.validateSignerLayout\(\{ fields: plan\.signerFields, signers \}\)/.test(SRC));
  ok('still nothing sent from the template server', !/emailLink|mintSignerLink|sendEmail|twilio|resend/i.test(SRC.replace(/sendEmail:false/g, '')));
  const PAGE = parseTags(fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'pdf-templates.html'), 'utf8'));
  ok('the fill page has the co-owner box and a place for the named boxes', !!PAGE.byId('ptCosigner') && !!PAGE.byId('ptCustom'));
  const SETUP = parseTags(fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'esign-setup.html'), 'utf8'));
  const tools = SETUP.$$('.su-tool').map((b) => b.attrs['data-fill']).filter(Boolean);
  ok('the placement page offers the named boxes and the co-owner choice', ['custom_text', 'custom_paragraph', 'custom_money', 'rep_check', 'cosigner_name'].every((f) => tools.includes(f))
    && SETUP.$$('#suRole option').map((o) => o.attrs.value).join() === 'signer,signer2' && !!SETUP.byId('suBoxName'));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
