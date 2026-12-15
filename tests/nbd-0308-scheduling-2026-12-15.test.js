/**
 * tests/nbd-0308-scheduling-2026-12-15.test.js — the scheduling bugs Joe hit
 * on Dec 14 2026 while scheduling a siding job (record NBD-0308).
 *
 *   1. Add Event had no end time, duration, timezone, assignee or notify toggle.
 *
 * Run: node tests/nbd-0308-scheduling-2026-12-15.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ── 1. Add Event: end time, duration, timezone, assignee, notify ──────────
console.log('\n1. Add Event fields');
{
  const E = require(path.join(ROOT, 'docs/pro/js/lead-events.js'));
  const start = new Date(2026, 11, 16, 9, 0);
  const end = new Date(2026, 11, 16, 15, 30);
  const ev = E.build('L1', { title: 'Siding install', when: start, end: end, assignedTo: 'u2', assignedToName: 'Crew Lead', notify: true, timeZone: 'America/New_York' }, { uid: 'u1', email: 'jo@x' });
  ok('an end time becomes durationMin and endAt', ev && ev.durationMin === 390 && ev.endAt === end.toISOString(), ev && JSON.stringify({ d: ev.durationMin, e: ev.endAt }));
  ok('the assignee is kept (uid and name)', ev && ev.assignedTo === 'u2' && ev.assignedToName === 'Crew Lead');
  ok('the notify toggle is kept', ev && ev.notify === true);
  ok('the time zone the time was entered in is kept', ev && ev.timeZone === 'America/New_York');
  const d = E.build('L1', { title: 'Walk-through', when: start, durationMin: 90 }, { uid: 'u1' });
  ok('a duration alone sets endAt', d && d.durationMin === 90 && d.endAt === new Date(start.getTime() + 90 * 60000).toISOString());
  const bad = E.build('L1', { title: 'x', when: start, end: new Date(start.getTime() - 60000) }, { uid: 'u1' });
  ok('an end before the start is dropped, not saved backwards', bad && bad.durationMin == null && bad.endAt == null);
  const old = E.build('L1', { title: 'Old shape', when: start }, { uid: 'u1' });
  ok('an event with none of the new fields keeps the old shape (no assignee, notify on)', old && old.assignedTo == null && old.notify === true && old.durationMin == null);
  const off = E.build('L1', { title: 'Quiet', when: start, notify: false }, { uid: 'u1' });
  ok('notify off is stored as false', off && off.notify === false);
  ok('the assignee name is capped', E.build('L1', { title: 'x', when: start, assignedTo: 'u2', assignedToName: 'n'.repeat(500) }, {}).assignedToName.length <= 120);

  const ui = read('docs/pro/js/customer-tasks-ui.js');
  const modal = ui.slice(ui.indexOf('const eventModalHTML'), ui.indexOf('// Inject task modal on page load'));
  ok('the Add Event form has an end time', /id="eventEnd"/.test(modal));
  ok('…a duration picker', /id="eventDuration"/.test(modal));
  ok('…an assignee picker', /id="eventAssignee"/.test(modal));
  ok('…a notify toggle', /id="eventNotify"[^>]*type="checkbox"|type="checkbox"[^>]*id="eventNotify"/.test(modal));
  ok('…and shows the time zone', /id="eventTz"/.test(modal));
  ok('the form adds no inline style or handler', !/\son[a-z]+=/i.test(modal) && !/style="(?!margin:0;)/.test(modal));
  const save = ui.slice(ui.indexOf('window.saveEvent = async function'), ui.indexOf('window.saveTask = async function'));
  ok('saveEvent sends end, assignee, notify and zone to the one writer', /end:/.test(save) && /assignedTo:/.test(save) && /notify:/.test(save) && /timeZone:/.test(save));
  const html = read('docs/pro/customer.html');
  ok('the customer page loads the team roster helper before the tasks UI', html.indexOf('js/team-names.js') > -1 && html.indexOf('js/team-names.js') < html.indexOf('js/customer-tasks-ui.js'));

  const push = read('functions/push-functions.js');
  const evBlock = push.slice(push.indexOf("collectionGroup('tasks')"), push.indexOf('await Promise.allSettled(evSends)'));
  ok('the 30-minute reminder skips an event with notify off', /t\.notify === false/.test(evBlock));
  ok('…and goes to the assignee when there is one', /t\.assignedTo \|\| t\.userId/.test(evBlock));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
