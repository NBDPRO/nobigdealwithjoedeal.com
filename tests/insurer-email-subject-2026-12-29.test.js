/**
 * tests/insurer-email-subject-2026-12-29.test.js
 *
 * ADD-13, first part: an email a person writes to the insurer from the CRM opens with the claim number and
 * the property address in its subject, once, in one form ("Claim 12345, 12 Main St: photos").
 * Built by docs/pro/js/claim-core.js emailSubject; used by the claim card's Email links (adjuster, claim
 * handler) and by the document viewer's Email button on papers written for the insurer.
 * Synthetic data only. Run: node tests/insurer-email-subject-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}

const panel = { innerHTML: '' };
const document = { getElementById: (id) => (id === 'insurancePanel' ? panel : null), addEventListener() {}, querySelector: () => null };
const window = { document, addEventListener() {} };
vm.runInContext(read('claim-core.js'), vm.createContext({ window, document, console, setTimeout }));
const C = window.ClaimCore;
const S = C.emailSubject;
const lead = { jobType: 'insurance', claimNumber: '12345', address: '12 Main St, Sampletown, OH 45000' };

console.log('\n1. the subject');
ok('claim number, street, then what it is about', S(lead, 'photos') === 'Claim 12345, 12 Main St: photos', S(lead, 'photos'));
ok('no topic: claim number and street', S(lead) === 'Claim 12345, 12 Main St', S(lead));
ok('an apartment stays with the street', S(Object.assign({}, lead, { address: '12 Main St, Apt 4, Sampletown' }), 'photos') === 'Claim 12345, 12 Main St Apt 4: photos');
ok('no address on file: the claim number alone', S(Object.assign({}, lead, { address: '' }), 'photos') === 'Claim 12345: photos');
ok('a job with no track set but a claim number on file counts', S(Object.assign({}, lead, { jobType: '' }), 'photos') === 'Claim 12345, 12 Main St: photos');

console.log('\n2. never twice');
for (const typed of ['Claim 12345', 'claim #12345', 'Claim No. 12345', '#12345']) {
  ok('the field typed as "' + typed + '"', S(Object.assign({}, lead, { claimNumber: typed }), 'photos') === 'Claim 12345, 12 Main St: photos');
}
ok('a subject that has both is left alone', S(lead, 'Claim 12345, 12 Main St: photos') === 'Claim 12345, 12 Main St: photos');
ok('a subject that has the number gets the street only', S(lead, 'Photos for claim #12345') === '12 Main St: Photos for claim #12345');
ok('a longer number holding this one is not this one', S(lead, 'order 9123456') === 'Claim 12345, 12 Main St: order 9123456');

console.log('\n3. only an insurance job with a claim number');
for (const t of ['cash', 'finance', 'warranty']) ok(t + ' job: nothing', S(Object.assign({}, lead, { jobType: t }), 'photos') === '');
ok('no claim number: nothing', S(Object.assign({}, lead, { claimNumber: ' ' }), 'photos') === '');
ok('no lead: nothing', S(null, 'photos') === '' && S(undefined) === '');

console.log('\n4. header safe');
const evil = S({ claimNumber: '12345\r\nBcc: a@example.com', address: '12 Main St\u2028X, Y' }, 'photos\nTo: b@example.com');
ok('no line break or control character survives', !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(evil), evil);
ok('a very long value is cut', S({ claimNumber: '9'.repeat(5000), address: 'A'.repeat(5000) }, 'x'.repeat(5000)).length < 400);

console.log('\n5. the claim card');
window.ClaimPanel.render('insurancePanel', Object.assign({ adjusterName: 'Pat', adjusterEmail: 'adj@example.com', claimHandlerEmail: 'h@example.com' }, lead));
const links = panel.innerHTML.match(/href="mailto:[^"]*"/g) || [];
ok('adjuster and claim handler links carry it', links.length === 2 && links.every((l) => l.endsWith('?subject=Claim%2012345%2C%2012%20Main%20St"')), links);
window.ClaimPanel.render('insurancePanel', { claimNumber: '1"><b>&x\r\nBcc:', adjusterEmail: 'adj@example.com' });
const bad = (panel.innerHTML.match(/href="mailto:[^"]*"/g) || [])[0];
ok('markup and line breaks cannot leave the link', !!bad && !/[<>\r\n]|%0D|%0A/i.test(bad), bad);
window.ClaimPanel.render('insurancePanel', { adjusterEmail: 'adj@example.com' });
ok('no claim number: the plain link of before', panel.innerHTML.includes('href="mailto:adj@example.com"'));

console.log('\n6. papers in the document viewer');
ok('the two insurer papers', C.paperSubject('supplement_request', lead) === 'Claim 12345, 12 Main St: supplement request'
  && C.paperSubject('inspectionInsurance', lead) === 'Claim 12345, 12 Main St: roof damage report');
ok('no other paper (contract, invoice, a prototype name)', ['contract', 'invoice', 'inspectionHomeowner', 'constructor', undefined].every((t) => C.paperSubject(t, lead) === ''));
const src = read('nbd-doc-viewer.js');
const fn = src.slice(src.indexOf('  function handleEmail() {'), src.indexOf('  async function handlePrint()'));
const mail = (ctx) => { const w = { location: {} }; new Function('currentContext', 'window', fn + '\nhandleEmail();')(ctx, w); return w.location.href; };
ok('the viewer uses it when the paper has one', mail({ title: 'T', emailSubject: 'Claim 1, 2 A St: photos' }).startsWith('mailto:?subject=Claim%201%2C%202%20A%20St%3A%20photos&body='));
ok('every other paper keeps its title', mail({ title: 'Contract' }).startsWith('mailto:?subject=Contract&body='));
const pr = read('photo-report.js');
const isub = new Function('window', pr.slice(pr.indexOf('  function _insurerSubject('), pr.indexOf('  async function _tryServerRenderPhotoReport(')) + '\nreturn _insurerSubject;')(window);
ok('the adjuster photo report: yes; the homeowner one: no', isub('adjuster', lead) === 'Claim 12345, 12 Main St: photos' && isub('homeowner', lead) === '');
const v2 = read('estimate-v2-ui.js');
const v2fn = (insurance) => new Function('window', 'state', v2.slice(v2.indexOf('  function _insurerSubject('), v2.indexOf('  // Resolves to the saved estimate id, or null')) + '\nreturn _insurerSubject;')(
  { ClaimCore: C, EstimateFinalization: { docParts: { isInsuranceJob: () => insurance, quoteLead: () => lead } } }, { claim: { number: '' }, customer: { address: '' } });
ok('the builder\'s insurer scopes, from the linked lead', v2fn(true)('insurance-scope') === 'Claim 12345, 12 Main St: scope of work' && v2fn(true)('plain-scope') !== '');
ok('not the homeowner\'s quote, not a cash job\'s itemized copy', v2fn(true)('retail-quote') === '' && v2fn(true)('internal-view') === '' && v2fn(false)('insurance-scope') === '');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
