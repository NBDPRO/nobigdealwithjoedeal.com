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

console.log('lead rules');
{
  const R = (l) => NS.fromLead(Object.assign({ id: 'L' }, l), NOW, TODAY);
  const ago = (d) => NOW - d * DAY;
  let r = R({ stage: 'inspected', hailHit: { at: ago(2), sizeInches: 1.25 } });
  ok('storm: hail 1.25 in, 2 days ago → schedule inspection, says size and day', r && r.action === 'schedule_inspection' && /Hail \(1\.25 in\)/.test(r.why) && /Dec 1/.test(r.why) && r.source === 'lead', r);
  ok('storm control: pea hail (0.5 in) → nothing', R({ stage: 'inspected', hailHit: { at: ago(2), sizeInches: 0.5 } }) === null);
  ok('storm control: 20 days ago → nothing', R({ stage: 'inspected', hailHit: { at: ago(20), sizeInches: 2 } }) === null);
  ok('storm control: mid-build job → nothing', R({ stage: 'crew_scheduled', hailHit: { at: ago(1), sizeInches: 2 } }) === null);
  ok('storm reads foundAt too', !!R({ stage: 'new', lastContactedAt: ago(1), hailHit: { foundAt: { seconds: ago(1) / 1000 }, sizeInches: 1 } }));
  r = R({ stage: 'new', createdAt: ago(1) });
  ok('new lead, never contacted → call back today', r && r.action === 'call_back' && r.by === TODAY && /New lead from Dec 2, not contacted/.test(r.why), r);
  ok('new lead control: already contacted → nothing', R({ stage: 'new', createdAt: ago(1), lastContactedAt: ago(0.5) }) === null);
  ok('new lead control: created 40 days ago → nothing', R({ stage: 'new', createdAt: ago(40) }) === null);
  ok('a stage label with spaces normalizes ("Final Payment")', R({ stage: 'Final Payment' }).action === 'collect_payment');
  ok('payment stage → collect payment', R({ stage: 'collections' }).action === 'collect_payment');
  r = R({ stage: 'estimate_sent_cash', stageStartedAt: ago(8) });
  ok('estimate out 8 days, no contact → follow up, says how long', r && r.action === 'follow_up_estimate' && /out 8 days/.test(r.why), r);
  ok('estimate control: called 2 days ago → nothing', R({ stage: 'estimate_sent_cash', stageStartedAt: ago(8), lastContactedAt: ago(2) }) === null);
  ok('estimate control: sent 3 days ago → nothing', R({ stage: 'negotiating', stageStartedAt: ago(3) }) === null);
  r = R({ stage: 'install_complete', stageStartedAt: ago(10) });
  ok('job done 10 days ago, no review asked → ask for a review', r && r.action === 'ask_review' && /Job finished Nov 23/.test(r.why), r);
  ok('review control: already asked / declined → nothing', R({ stage: 'closed', stageStartedAt: ago(10), reviewRequested: true }) === null && R({ stage: 'closed', stageStartedAt: ago(10), reviewAskDeclined: true }) === null);
  r = R({ stage: 'closed', stageStartedAt: ago(200), lastContactedAt: ago(150) });
  ok('closed 200 days ago, last reached 150 days ago → win-back check-in, says months', r && r.action === 'call_back' && /about 5 months ago/.test(r.why), r);
  ok('win-back control: a win-back note 30 days ago → nothing', R({ stage: 'closed', stageStartedAt: ago(200), lastWinbackAt: ago(30) }) === null);
  ok('win-back control: closed 70 days ago → past the review window, win-back not due → nothing', R({ stage: 'closed', stageStartedAt: ago(70) }) === null);
  ok('lost → nothing, even with hail', R({ stage: 'lost', hailHit: { at: ago(1), sizeInches: 2 } }) === null);
  ok('snoozed → nothing', R({ stage: 'collections', snoozedUntil: ago(-3) }) === null);
  ok('a follow-up date ahead (Jo has a plan) → no rule speaks, storm included', R({ stage: 'collections', followUp: '2026-12-10' }) === null && R({ stage: 'collections', followUp: '2026-12-10', hailHit: { at: ago(1), sizeInches: 1 } }) === null);
  ok('a follow-up date in the past does not silence the rules', R({ stage: 'collections', followUp: '2026-11-01' }).action === 'collect_payment');
  ok('storm outranks payment (first rule wins)', R({ stage: 'collections', hailHit: { at: ago(1), sizeInches: 1 } }).action === 'schedule_inspection');
  ok('test data never shows', R({ stage: 'new', e2eTestData: true }) === null);
  ok('forPerson: an open call step beats every rule', NS.forPerson({ id: 'L1', stage: 'collections' }, [call()], NOW, TODAY).source === 'call');
  ok('forPerson: no call → the rule', NS.forPerson({ id: 'L1', stage: 'collections' }, [], NOW, TODAY).action === 'collect_payment');
}


console.log('\nholds: ✓ Done / Not this / Snooze on a row (2026-12-03)');
{
  const c = call();  // an open schedule_inspection step
  const lead = (hold) => ({ id: 'L1', stage: 'collections', nextStepHold: hold });
  ok('holdFor done = that action, 7 days', JSON.stringify(NS.holdFor('done', 'call_back', NOW)) === JSON.stringify({ action: 'call_back', untilMs: NOW + 7 * DAY, kind: 'done' }));
  ok('holdFor skip = 30 days; an unknown action or kind gives no hold', NS.holdFor('skip', 'call_back', NOW).untilMs === NOW + 30 * DAY && NS.holdFor('skip', 'hack', NOW) === null && NS.holdFor('later', 'call_back', NOW) === null);
  ok('holdFor snooze = every step until the date; a past date gives none', NS.holdFor('snooze', null, NOW, NOW + 3 * DAY).action === '*' && NS.holdFor('snooze', null, NOW, NOW - 1) === null);
  ok('a held call step is skipped and the rule speaks instead', NS.forPerson(lead(NS.holdFor('done', 'schedule_inspection', NOW)), [c], NOW, TODAY).action === 'collect_payment');
  ok('control: a hold on a different action leaves the call step', NS.forPerson(lead(NS.holdFor('done', 'send_estimate', NOW)), [c], NOW, TODAY).source === 'call');
  ok('a held rule step gives no step (no other rule is promoted)', NS.forPerson(lead(NS.holdFor('skip', 'collect_payment', NOW)), [], NOW, TODAY) === null);
  ok('a snooze holds every step for the person', NS.forPerson(lead(NS.holdFor('snooze', null, NOW, NOW + DAY)), [c], NOW, TODAY) === null);
  ok('an expired hold is ignored', NS.forPerson(lead({ action: '*', untilMs: NOW - 1, kind: 'snooze' }), [c], NOW, TODAY).source === 'call');
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
