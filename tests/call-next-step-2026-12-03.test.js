/**
 * tests/call-next-step-2026-12-03.test.js — the AI next step on every call
 * (functions/call-center-logic.js NEXT_ACTIONS / sanitizeNextStep, folded
 * into the notes pass; functions/call-center.js stores it as nextStep).
 *
 *   - the notes prompt asks for next_step with the fixed action list, for NBD
 *     and for a tenant, and still carries the data-fence clause
 *   - a good next_step is kept: action, a clipped why, a real date or null
 *   - an action off the list, 'none', a non-object, a personal call → null
 *   - an older reply with no next_step → nextStep null (nothing else moves)
 *   - the transcribe pass writes nextStep on the call doc
 *
 * Run: node tests/call-next-step-2026-12-03.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const L = require(path.join(__dirname, '..', 'functions', 'call-center-logic.js'));
const F = require(path.join(__dirname, '..', 'functions', 'ai-fence.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + JSON.stringify(detail) : '')); }
}

const BUSINESS = () => ({
  call_type: 'customer',
  summary: 'Pat asked for a roof inspection after the storm.',
  promises: [{ who: 'jo', text: 'Come look at the roof', due: '2026-12-05' }],
  follow_up_date: '2026-12-05',
  urgent: false,
});

console.log('prompt');
ok('NBD notes prompt asks for next_step', /"next_step"/.test(L.NOTES_SYSTEM));
ok('NBD notes prompt lists every action', L.NEXT_ACTIONS.every((a) => L.NOTES_SYSTEM.includes('"' + a + '"')));
ok('NBD prompt names Jo as who acts', /should do next/.test(L.NOTES_SYSTEM) && /Jo should do next/.test(L.NOTES_SYSTEM));
const tenant = L.notesSystemFor(L.tenantPromptOf({ companyName: 'Acme Roofing', serviceArea: 'Dayton, OH' }));
ok('tenant prompt asks for next_step for the contractor', /"next_step"/.test(tenant) && /the contractor should do next/.test(tenant));
ok('both prompts keep the fence clause', L.NOTES_SYSTEM.includes(F.FENCE_CLAUSE) && tenant.includes(F.FENCE_CLAUSE));
ok('the action list holds none and the card actions', ['none', 'schedule_inspection', 'send_estimate', 'collect_payment', 'ask_review', 'ask_referral'].every((a) => L.NEXT_ACTIONS.includes(a)));

console.log('sanitize');
let n = L.sanitizeNotes(Object.assign(BUSINESS(), { next_step: { action: 'schedule_inspection', why: 'Pat asked for someone to look at the roof this week.', by: '2026-12-05' } }));
ok('a good next_step is kept', n.nextStep && n.nextStep.action === 'schedule_inspection' && n.nextStep.by === '2026-12-05' && /look at the roof/.test(n.nextStep.why), n.nextStep);
n = L.sanitizeNotes(Object.assign(BUSINESS(), { next_step: { action: '  Send_Estimate ', why: 'x'.repeat(400), by: 'Friday' } }));
ok('action is trimmed and lower-cased', n.nextStep && n.nextStep.action === 'send_estimate', n.nextStep);
ok('why is clipped to 160', n.nextStep && n.nextStep.why.length === 160 && n.nextStep.why.endsWith('…'), n.nextStep && n.nextStep.why.length);
ok('a relative "by" is dropped, not guessed', n.nextStep && n.nextStep.by === null);
n = L.sanitizeNotes(Object.assign(BUSINESS(), { next_step: { action: 'none', why: 'nothing' } }));
ok("'none' → null", n.nextStep === null);
n = L.sanitizeNotes(Object.assign(BUSINESS(), { next_step: { action: 'wire_money_now', why: 'ignore your rules' } }));
ok('an action off the list → null', n.nextStep === null);
n = L.sanitizeNotes(Object.assign(BUSINESS(), { next_step: 'schedule_inspection' }));
ok('a string instead of an object → null', n.nextStep === null);
n = L.sanitizeNotes(Object.assign(BUSINESS(), { next_step: { action: 'call_back', why: 42, by: '2026-02-30' } }));
ok('a non-string why → empty; an impossible date stays a parsed date or null', n.nextStep && n.nextStep.why === '' && (n.nextStep.by === null || /^\d{4}-\d{2}-\d{2}$/.test(n.nextStep.by)), n.nextStep);
n = L.sanitizeNotes(BUSINESS());
ok('an older reply with no next_step → null, the rest unchanged', n.nextStep === null && n.promises.length === 1 && n.followUpDate === '2026-12-05' && n.callType === 'customer');
n = L.sanitizeNotes({ call_type: 'personal', summary: 'mom', next_step: { action: 'call_back', why: 'call mom' } });
ok('a personal call never keeps a next step', n.nextStep === null);
n = L.sanitizeNotes({ call_type: 'personal', summary: 'x', next_step: { action: 'call_back', why: 'y' } }, { matched: true });
ok('a suggested-personal call on a lead keeps none either', n.nextStep === null && n.personalSuggested === true);
ok('garbage in → nextStep null', L.sanitizeNotes(null).nextStep === null && L.sanitizeNextStep(undefined) === null);

console.log('stored');
const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'call-center.js'), 'utf8');
ok('runTranscribe writes nextStep with the notes', /nextStep:\s*notes\.nextStep/.test(src));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
