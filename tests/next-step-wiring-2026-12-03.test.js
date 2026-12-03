/**
 * tests/next-step-wiring-2026-12-03.test.js - a call's next step reaches every screen that has the lead.
 *
 * The server copies the newest open call's step onto the lead (lead.callNextStep { action, by, callId, atMs }, no call
 * text). Two readers:
 *   - docs/pro/js/next-step-logic.js fromLeadCopy (call center / customer page), used by forPerson after the calls
 *   - docs/pro/js/smart-followup.js callStepOf, which feeds the board pill, the customer page panel and the Home
 *     morning top 5; it is pinned EQUAL to fromLeadCopy over a matrix, and its suggestion is always a CALL (Act dials,
 *     never sends a text)
 *
 * Run: node tests/next-step-wiring-2026-12-03.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const NS = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'next-step-logic.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}

const NOW = Date.parse('2026-12-03T17:00:00Z'), DAY = 86400000, TODAY = '2026-12-03';

function loadSF() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/smart-followup.js'), 'utf8');
  const win = { addEventListener() {}, removeEventListener() {}, location: { pathname: '/pro/dashboard' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, addEventListener() {}, remove() {}, classList: { add() {}, remove() {} }, dataset: {}, click() {} });
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } }
  const sandbox = { window: win, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement() { return noop(); }, body: noop(), readyState: 'complete' },
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date: FakeDate, Math, JSON, Promise };
  vm.runInNewContext(src, sandbox, { filename: 'smart-followup.js' });
  return win;
}
const win = loadSF();
const SF = win.SmartFollowup;

const lead = (o) => Object.assign({ id: 'L1', firstName: 'Pat', lastName: 'Lee', phone: '5135550201', stage: 'inspected',
  callNextStep: { action: 'schedule_inspection', by: '2026-12-05', callId: 'c1', atMs: NOW - DAY } }, o || {});

console.log('labels');
ok('Smart Follow-up knows exactly the shared actions', JSON.stringify(Object.keys(SF.CALL_STEP_LABELS).sort()) === JSON.stringify(NS.ACTION_KEYS.slice().sort()));
ok('...with the same words', NS.ACTION_KEYS.every((k) => SF.CALL_STEP_LABELS[k] === NS.ACTIONS[k].label));

console.log('the same gates in both readers');
const matrix = {
  'fresh step': lead(),
  'no step': lead({ callNextStep: null }),
  'unknown action': lead({ callNextStep: { action: 'hack', atMs: NOW - DAY } }),
  '29 days old': lead({ callNextStep: { action: 'call_back', atMs: NOW - 29 * DAY } }),
  '31 days old': lead({ callNextStep: { action: 'call_back', atMs: NOW - 31 * DAY } }),
  'stage moved after the call': lead({ stageStartedAt: { seconds: (NOW - 1000) / 1000 } }),
  'stage moved before the call': lead({ stageStartedAt: NOW - 5 * DAY }),
  'no atMs': lead({ callNextStep: { action: 'call_back' } }),
  'a string, not an object': lead({ callNextStep: 'call_back' }),
  'bad by-date': lead({ callNextStep: { action: 'collect_payment', by: 'Friday', atMs: NOW - DAY } }),
};
Object.keys(matrix).forEach((k) => {
  const a = NS.fromLeadCopy(matrix[k], NOW, TODAY), b = SF._callStepOf(matrix[k], NOW);
  ok(k + ': both agree (' + (a ? a.action : 'none') + ')', (!a && !b) || (a && b && a.action === b.nextStep.action && a.by === b.nextStep.by), { shared: a, smart: b });
});
ok('a deleted lead: the shared reader shows nothing', NS.fromLeadCopy(lead({ deleted: true }), NOW, TODAY) === null);

console.log('shared reader');
let s = NS.fromLeadCopy(lead(), NOW, TODAY);
ok('the lead copy is a call step with only "when" as the why', s && s.source === 'call' && s.callId === 'c1' && s.why === 'From your call on Dec 2.', s);
ok('forPerson: an open call beats the lead copy', NS.forPerson(lead(), [{ id: 'c9', status: 'noted', startedAtMs: NOW - 3600e3, nextStep: { action: 'collect_payment', why: 'pay', by: null } }], NOW, TODAY).callId === 'c9');
ok('forPerson: no open call → the lead copy', NS.forPerson(lead(), [], NOW, TODAY).callId === 'c1');

console.log('Smart Follow-up');
let sug = SF.computeSuggestion(lead());
ok('the call step is the suggestion, ahead of every heuristic', sug && sug.signals.join() === 'call-next-step' && sug.headline === 'Schedule inspection — Pat Lee' && sug.nextStep.action === 'schedule_inspection', sug);
ok('...as a CALL (Act dials; it never sends a text)', sug.action === 'call' && sug.channel === 'call' && sug.draft === null);
ok('...today when the call was in the last 2 days', sug.priority === 'today');
ok('...and the reasoning says when and by when', /your call on Dec 2, by 2026-12-05\./.test(sug.reasoning), sug.reasoning);
sug = SF.computeSuggestion(lead({ callNextStep: { action: 'collect_payment', by: '2026-12-01', atMs: NOW - 10 * DAY } }));
ok('an older call step that is due is still today', sug.priority === 'today' && /due 2026-12-01/.test(sug.reasoning), sug);
sug = SF.computeSuggestion(lead({ callNextStep: { action: 'ask_review', by: null, atMs: NOW - 10 * DAY } }));
ok('an older undated step is this week', sug.priority === 'this-week');
sug = SF.computeSuggestion(lead({ stage: 'closed' }));
ok('control: a closed deal still says no action (terminal wins)', sug.priority === 'wait');
sug = SF.computeSuggestion(lead({ callNextStep: null }));
ok('control: no call step → the old heuristics answer (not call-next-step)', !sug || sug.signals.indexOf('call-next-step') < 0);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
