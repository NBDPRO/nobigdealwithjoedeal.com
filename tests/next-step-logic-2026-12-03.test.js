/**
 * tests/next-step-logic-2026-12-03.test.js - the shared "what to do next" (docs/pro/js/next-step-logic.js).
 *
 *   - the client's actions are exactly the server's NEXT_ACTIONS minus 'none'
 *   - fromCall: only an open, recent, noted call with a known action counts; a stage move after the call retires it
 *   - dueState / scoreOf: late beats today beats soon; urgent beats everything
 *   - forPerson: picks the best open call step; ties go to the newer call; no call step → lead rules
 *
 * Run: node tests/next-step-logic-2026-12-03.test.js
 */
'use strict';

const path = require('path');
const NS = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'next-step-logic.js'));
const L = require(path.join(__dirname, '..', 'functions', 'call-center-logic.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}

const TODAY = '2026-12-03';
const NOW = Date.parse('2026-12-03T17:00:00Z');
const DAY = 86400000;
const call = (o) => Object.assign({ id: 'c1', leadId: 'L1', status: 'noted', callType: 'customer', startedAtMs: NOW - DAY,
  nextStep: { action: 'schedule_inspection', why: 'Pat asked for an inspection.', by: '2026-12-05' } }, o || {});

console.log('parity');
ok('client actions == server NEXT_ACTIONS minus none', JSON.stringify(NS.ACTION_KEYS.slice().sort()) === JSON.stringify(L.NEXT_ACTIONS.filter((a) => a !== 'none').sort()), [NS.ACTION_KEYS, L.NEXT_ACTIONS]);
ok('every action has a label and an icon', NS.ACTION_KEYS.every((k) => NS.ACTIONS[k].label && NS.ACTIONS[k].icon));

console.log('fromCall');
let s = NS.fromCall(call(), null, NOW, TODAY);
ok('an open noted call gives its step', s && s.action === 'schedule_inspection' && s.source === 'call' && s.callId === 'c1' && s.leadId === 'L1' && s.by === '2026-12-05', s);
ok('handled → none', NS.fromCall(call({ handledAtMs: NOW }), null, NOW, TODAY) === null);
ok('not noted yet → none', NS.fromCall(call({ status: 'pending' }), null, NOW, TODAY) === null);
ok('personal / spam → none', NS.fromCall(call({ callType: 'personal' }), null, NOW, TODAY) === null && NS.fromCall(call({ callType: 'spam' }), null, NOW, TODAY) === null);
ok('a text day → none', NS.fromCall(call({ channel: 'text' }), null, NOW, TODAY) === null);
ok('no nextStep / unknown action → none', NS.fromCall(call({ nextStep: null }), null, NOW, TODAY) === null && NS.fromCall(call({ nextStep: { action: 'hack' } }), null, NOW, TODAY) === null);
ok('older than 30 days → none', NS.fromCall(call({ startedAtMs: NOW - 31 * DAY }), null, NOW, TODAY) === null);
ok('29 days → still counts', !!NS.fromCall(call({ startedAtMs: NOW - 29 * DAY }), null, NOW, TODAY));
ok('lead moved stage after the call → none', NS.fromCall(call(), { stageStartedAt: NOW - 1000 }, NOW, TODAY) === null);
ok('lead moved stage before the call → still counts', !!NS.fromCall(call(), { stageStartedAt: { seconds: (NOW - 5 * DAY) / 1000 } }, NOW, TODAY));
ok('a bad by-date is dropped', NS.fromCall(call({ nextStep: { action: 'call_back', why: 'x', by: 'Friday' } }), null, NOW, TODAY).by === null);

console.log('due + score');
ok('late', NS.dueState('2026-12-01', TODAY).state === 'late' && NS.dueState('2026-12-01', TODAY).text === '2 days late');
ok('one day late is singular', NS.dueState('2026-12-02', TODAY).text === '1 day late');
ok('today', NS.dueState(TODAY, TODAY).state === 'today');
ok('soon names the weekday', NS.dueState('2026-12-05', TODAY).state === 'soon' && NS.dueState('2026-12-05', TODAY).text === 'Due Sat');
ok('far and none', NS.dueState('2026-12-20', TODAY).state === '' && NS.dueState(null, TODAY).text === '');
ok('late > today > soon > none (same action)', NS.scoreOf('call_back', '2026-12-01', TODAY) > NS.scoreOf('call_back', TODAY, TODAY) && NS.scoreOf('call_back', TODAY, TODAY) > NS.scoreOf('call_back', '2026-12-05', TODAY) && NS.scoreOf('call_back', '2026-12-05', TODAY) > NS.scoreOf('call_back', null, TODAY));
ok('urgent beats a late heavier action', NS.scoreOf('ask_review', null, TODAY, true) > NS.scoreOf('ask_review', '2026-12-01', TODAY, false));

console.log('forPerson');
const older = call({ id: 'old', startedAtMs: NOW - 3 * DAY, nextStep: { action: 'ask_review', why: 'done', by: null } });
const newer = call({ id: 'new', startedAtMs: NOW - DAY, nextStep: { action: 'collect_payment', why: 'they said pay Friday', by: '2026-12-01' } });
s = NS.forPerson({ id: 'L1' }, [older, newer], NOW, TODAY);
ok('the higher-scoring open step wins', s && s.callId === 'new', s);
const tieA = call({ id: 'a', startedAtMs: NOW - 2 * DAY, nextStep: { action: 'call_back', why: 'a', by: null } });
const tieB = call({ id: 'b', startedAtMs: NOW - DAY, nextStep: { action: 'call_back', why: 'b', by: null } });
ok('a tie goes to the newer call', NS.forPerson(null, [tieA, tieB], NOW, TODAY).callId === 'b' && NS.forPerson(null, [tieB, tieA], NOW, TODAY).callId === 'b');
ok('no open step and no rule → null', NS.forPerson({ id: 'L1' }, [call({ handledAtMs: NOW })], NOW, TODAY) === null);
ok('a deleted lead gets no rule step', NS.fromLead({ id: 'x', deleted: true }, NOW, TODAY) === null);
ok('describe gives words', NS.describe(NS.fromCall(call(), null, NOW, TODAY), TODAY).label === 'Schedule inspection');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
