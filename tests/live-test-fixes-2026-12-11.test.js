/**
 * tests/live-test-fixes-2026-12-11.test.js — the Dec 10 live-test fixes (NBD-0133 / NBD-0256 / NBD-0223).
 * Pure logic run for real (claim extraction, task dedupe, carrier conflict, prompt grounding) plus structural
 * checks on the UI hooks. Fictional fixtures only.
 * Run: node tests/live-test-fixes-2026-12-11.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

console.log('1. nosw probe');
const nosw = read('docs/pro/nosw.txt');
ok('docs/pro/nosw.txt ships (no 404 on every load) and is not a kill', nosw.trim() === 'off');
['docs/pro/js/dashboard-sw-bootstrap.js', 'docs/pro/js/offline-manager.js', 'docs/pro/js/pages/sw-register.js'].forEach((f) => {
  const s = read(f);
  ok(f + ': GET probe, never method HEAD', s.includes("fetch('/pro/nosw.txt'") && !s.includes("method: 'HEAD'"));
});

console.log('\n2. claim notes extraction');
{
  const ctx = { window: {}, document: {}, console };
  ctx.window = ctx;
  vm.runInNewContext(read('docs/pro/js/customer-live-fixes.js'), ctx);
  const x = ctx.NBDLiveFixes.extractClaim;
  const a = x('Spoke with adjuster. State Farm claim # 12-AB34-567, deductible $1,500. Roof is hail damaged.');
  ok('one carrier, claim # and deductible are read', a.carrier === 'State Farm' && a.claimNumber === '12-AB34-567' && a.deductible === 1500 && !a.conflict, JSON.stringify(a));
  const b = x('Husband says Allstate. Adjuster on the call said State Farm will inspect.');
  ok('two different carriers → conflict, no carrier guessed', b.conflict === true && b.carrier === null && b.carriers.length === 2);
  ok('a word after "claim" with no digit is not a claim number', x('claim approved yesterday').claimNumber === null);
  ok('empty text is harmless', x('').carrier === null && x(null).conflict === false);
}

console.log('\n3. voice consumer: dedupe + carrier');
{
  const V = require(path.join(ROOT, 'functions', 'voice-consumer-logic.js'));
  const fresh = [{ text: 'Call the adjuster', dueDate: '' }, { text: 'Send photos', dueDate: '' }];
  const open = [{ text: 'call the adjuster!' }, { title: 'Other' }];
  const out = V.dedupeTasks(fresh, open);
  ok('a task matching an open one (case/punctuation-insensitive) is dropped', out.length === 1 && out[0].text === 'Send photos');
  ok('duplicates inside the batch collapse', V.dedupeTasks([{ text: 'A b' }, { text: 'a  B.' }], []).length === 1);
  ok('carrier conflict: call says Allstate, lead says State Farm', V.carrierConflict({ insCarrier: 'State Farm' }, { insuranceDetails: { carrier: 'Allstate' } }) === true);
  ok('same carrier, different spelling: no conflict', V.carrierConflict({ insCarrier: 'State Farm' }, { insuranceDetails: { carrier: 'state farm ins.' } }) === false);
  ok('nothing on file: no conflict', V.carrierConflict({}, { insuranceDetails: { carrier: 'Allstate' } }) === false);
  const P = require(path.join(ROOT, 'functions', 'voice-prompts.js'));
  const prompt = P.buildAnalyzePrompt({ leadName: 'Pat Example', leadCarrier: 'State Farm', callType: 'adjuster', transcript: 'hello' });
  ok('prompt carries the carrier on file as fenced data and the no-mixing rule', prompt.includes('State Farm') && prompt.includes('never copy it from the carrier on file'));
}

console.log('\n4. UI hooks');
{
  const inv = read('docs/pro/js/customer-tasks-ui.js');
  ok('invoice ledger: voided hidden behind a toggle, drafts reported apart from Owed', inv.includes('toggleVoided') && inv.includes('Drafts, not sent') && inv.includes('Sent invoices only'));
  const cl = read('docs/pro/js/customer-checklist.js');
  ok('closed job: checklist says Closed, not 0 of 11', cl.includes("'Closed ✓'"));
  ok('checklist lazily loads the live-fixes card on the customer page only', cl.includes('customer-live-fixes.js') && cl.includes('/customer/.test(location.pathname)'));
  const sf = read('docs/pro/js/customer-smart-followup-panel.js');
  ok('AI SMS/Email goes through the confirm sheet and fails closed', sf.includes('_confirmSend') && sf.includes('send-confirm.js') && sf.includes('if (!okd) return;'));
  const sc = read('docs/pro/js/send-confirm.js');
  ok('send-confirm exposes ask() and never sends by itself', sc.includes('NBDSendConfirm') && !sc.includes('sendSms') && !sc.includes('sendEmail'));
  const dash = read('docs/pro/dashboard.html');
  ok('dashboard shows a loading line, not "0 leads", before data lands', dash.includes('Loading customers…'));
  const br = read('docs/pro/js/crm-portal-bridge.js');
  ok('archived/deleted drawers time out into a retryable error', br.includes('Could not load archived leads') && br.includes('Could not load deleted leads'));
}

console.log('\n──────────────────────────────');
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
