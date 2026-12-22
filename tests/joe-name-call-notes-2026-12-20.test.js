#!/usr/bin/env node
/**
 * tests/joe-name-call-notes-2026-12-20.test.js — J-043: the owner's name is
 * Joe, never Jo, in every AI notes prompt NBD's own feeds send, and the
 * one-off fix for stored summaries changes only the whole word "Jo".
 *
 * Run: node tests/joe-name-call-notes-2026-12-20.test.js
 */
'use strict';
const path = require('path');
const FN = path.join(__dirname, '..', 'functions');
let pass = 0, fail = 0; const failed = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failed.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const L = require(path.join(FN, 'call-center-logic.js'));
const TI = require(path.join(FN, 'text-inbox-logic.js'));
const VC = require(path.join(FN, 'visit-capture-logic.js'));
const S = require(path.join(__dirname, '..', 'scripts', 'fix-joe-name-in-call-notes.js'));

// "Jo" as a whole word, outside the quoted rule that says never to write it.
const saysJo = (s) => /\bJo\b/.test(String(s).replace(/never "Jo"|spells it Jo/g, ''));

console.log('\n1. NBD prompts name Joe');
const call = { startedAtMs: Date.UTC(2026, 11, 20, 15), direction: 'outbound', contactName: 'Pat' };
const notesPrompt = L.buildNotesPrompt({ call, transcript: 'hi', leadName: 'Pat Example' });
const inPrompt = L.buildNotesPrompt({ call: Object.assign({}, call, { direction: 'inbound' }), transcript: 'hi' });
ok('call notes system names Joe, never Jo', /made or taken by Joe,/.test(L.NOTES_SYSTEM) && !saysJo(L.NOTES_SYSTEM));
ok('call notes system says to write Joe even when the transcript says Jo', /never "Jo"/.test(L.NOTES_SYSTEM));
ok('the promises key stays "jo" and is explained', /"who": "jo" \| "them"/.test(L.NOTES_SYSTEM) && /"jo" in promises means Joe/.test(L.NOTES_SYSTEM));
ok('call facts system names Joe', /taken or made by Joe,/.test(L.factsSystemFor(null)) && !saysJo(L.factsSystemFor(null)));
ok('call user prompts say Joe', /Joe called them/.test(notesPrompt) && /They called Joe/.test(inPrompt) && /from Joe's phone contacts/.test(notesPrompt) && !saysJo(notesPrompt));
const day = { ymd: '2026-12-20', contactName: 'Pat', messages: [{ sentAtMs: Date.UTC(2026, 11, 20, 15), direction: 'outbound', body: 'On my way' }] };
const tp = TI.buildTextNotesPrompt({ day });
ok('text notes system names Joe, never Jo', /between Joe,/.test(TI.TEXT_NOTES_SYSTEM) && !saysJo(TI.TEXT_NOTES_SYSTEM));
ok('text day prompt labels his lines Joe', /\] Joe: On my way/.test(tp) && /from Joe's phone contacts/.test(tp) && !saysJo(tp));
ok('visit notes system names Joe, never Jo', /recorded by Joe,/.test(VC.VISIT_NOTES_SYSTEM) && !saysJo(VC.VISIT_NOTES_SYSTEM));
ok('a caller_name of "Joe" is not taken as the customer', L.sanitizeCallerFacts({ caller_name: 'Joe' }).name === null && L.sanitizeCallerFacts({ caller_name: 'Jo' }).name === null);

console.log('\n2. The stored-summary fix touches only the whole word "Jo"');
ok('Jo → Joe', S.fixName('Annie called Jo back. Jo stated they are late.') === 'Annie called Joe back. Joe stated they are late.');
ok('Jordan, Joanne, jo and Joe stay', S.fixName('Jordan and Joanne asked jo; Joe said yes') === 'Jordan and Joanne asked jo; Joe said yes');
ok('punctuation around the name', S.fixName("(Jo) Jo's truck, Jo.") === "(Joe) Joe's truck, Joe.");
const patch = S.patchFor({ summary: 'Jo called Debbie.', promises: [{ who: 'jo', text: 'Jo sends photos', due: '2026-12-21' }, { who: 'them', text: 'Call back', due: null }], nextStep: { action: 'call_back', why: 'Jo promised a call', by: null }, callType: 'customer' });
ok('patch fixes summary, promise text and next-step why only', patch && patch.summary === 'Joe called Debbie.' && patch.promises[0].text === 'Joe sends photos' && patch.promises[0].who === 'jo' && patch.promises[1].text === 'Call back' && patch.nextStep.why === 'Joe promised a call' && patch.nextStep.action === 'call_back' && !('callType' in patch), JSON.stringify(patch));
ok('nothing to fix → null', S.patchFor({ summary: 'Joe called Pat.', promises: [] }) === null && S.patchFor(null) === null);
ok('dry run is the default', S.parseArgs([]).apply === false && S.parseArgs(['--apply']).apply === true);

(async () => {
  console.log('\n3. Dry run writes nothing; --apply writes conditionally');
  const writes = [];
  const mkDoc = (id, data) => ({ id, data: () => data, updateTime: { t: id }, ref: { update: async (p, pre) => { writes.push({ id, p, pre }); } } });
  const db = { collection: (c) => ({ where: (f, op, v) => ({ get: async () => ({ docs: c === 'phone_calls' && v === S.OWNER ? [mkDoc('a', { summary: 'Jo called Pat.' }), mkDoc('b', { summary: 'Joe called Pat.' })] : [] }) }) }) };
  const quiet = () => {};
  const dry = await S.run({ db, args: { apply: false }, log: quiet });
  ok('dry run counts one to fix and writes nothing', dry.counts.toFix === 1 && writes.length === 0, JSON.stringify(dry.counts));
  const wet = await S.run({ db, args: { apply: true }, log: quiet });
  ok('--apply writes the one doc with its updateTime as a precondition', wet.counts.written === 1 && writes.length === 1 && writes[0].id === 'a' && writes[0].p.summary === 'Joe called Pat.' && writes[0].pre && writes[0].pre.lastUpdateTime);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('FAILED: ' + failed.join(' | ')); process.exit(1); }
})();
