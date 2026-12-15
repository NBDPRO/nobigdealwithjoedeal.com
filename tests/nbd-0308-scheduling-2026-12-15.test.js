/**
 * tests/nbd-0308-scheduling-2026-12-15.test.js — the scheduling bugs Joe hit
 * on Dec 14 2026 while scheduling a siding job (record NBD-0308).
 *
 *   1. Add Event had no end time, duration, timezone, assignee or notify toggle.
 *   3. The stage-move sheet was easy to miss, a stray tap reverted the move
 *      without a word, and the stage button lost its look after a move.
 *   4. Three separate scheduling fields: now one lead schedule (scheduledDate
 *      + scheduledStart + scheduledDurationMin / scheduledEndDate), set from
 *      Edit Info, the stage-move sheet or Add Event.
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

// ── 3. Stage-move sheet ───────────────────────────────────────────────────
console.log('\n3. Stage-move sheet');
{
  const sheet = read('docs/pro/js/stage-gate-sheet.js');
  ok('a tap on the dimmed backdrop no longer cancels the sheet', !/class="sgs-backdrop" data-sgs="cancel"/.test(sheet));
  const boot = read('docs/pro/js/customer-bootstrap.module.js');
  const gate = boot.slice(boot.indexOf('const saved = await sheet.open('), boot.indexOf('// ─── Warranty-claim guard'));
  ok('a cancelled sheet says the stage did not change, and why', /if \(!saved\) \{[\s\S]*?showToast\([\s\S]*?not changed[\s\S]*?return;/.test(gate));
  const apply = boot.slice(boot.indexOf('function _applyStageOnPage('), boot.indexOf('// Undo a one-tap stage move'));
  ok('the stage button keeps its button class after a move', /csi-stage-btn/.test(apply));
  ok('…the Edit Info stage picker learns the new stage', /editStage/.test(apply));
  ok('…and the days-in-stage badge restarts', /daysInStageBadge/.test(apply));
  const edit = read('docs/pro/js/customer-edit-modal.js');
  const t0 = edit.indexOf('closeEditCustomerModal();', edit.indexOf('jobValue feeds the profit-panel'));
  const tail = edit.slice(t0, edit.indexOf("btn.textContent = 'SAVE CHANGES'", t0));
  ok('Edit Info moves the stage before it says "updated", not after', tail.indexOf('progressStage(_si.stage)') > -1 && tail.indexOf('progressStage(_si.stage)') < tail.lastIndexOf("'Customer info updated'"));
}

// ── 4. One schedule ───────────────────────────────────────────────────────
console.log('\n4. One schedule');
{
  const E = require(path.join(ROOT, 'docs/pro/js/lead-events.js'));
  ok('lead-events exports scheduleFields', typeof E.scheduleFields === 'function');
  if (typeof E.scheduleFields === 'function') {
    const same = E.scheduleFields(new Date(2026, 11, 16, 9, 0), new Date(2026, 11, 16, 15, 30));
    ok('a same-day start and end → day, start time and length', same && same.scheduledDate === '2026-12-16' && same.scheduledStart === '09:00' && same.scheduledDurationMin === 390 && same.scheduledEndDate === null, JSON.stringify(same));
    const multi = E.scheduleFields(new Date(2026, 11, 16, 7, 0), new Date(2026, 11, 17, 16, 0));
    ok('a two-day job → start day, start time and last day', multi && multi.scheduledDate === '2026-12-16' && multi.scheduledStart === '07:00' && multi.scheduledEndDate === '2026-12-17' && multi.scheduledDurationMin === null, JSON.stringify(multi));
    const open = E.scheduleFields(new Date(2026, 11, 16, 7, 0), null);
    ok('no end → day and start time only', open && open.scheduledDate === '2026-12-16' && open.scheduledStart === '07:00' && open.scheduledDurationMin === null && open.scheduledEndDate === null);
    ok('a bad start → null', E.scheduleFields(new Date('x'), null) === null);
    const SW = require(path.join(ROOT, 'docs/pro/js/schedule-window.js'));
    ok('what it writes passes the schedule-window rules', SW.check(same).ok && SW.check(multi).ok && SW.check(open).ok);
  }
  const ui = read('docs/pro/js/customer-tasks-ui.js');
  const modal = ui.slice(ui.indexOf('const eventModalHTML'), ui.indexOf('// Inject task modal on page load'));
  ok('Add Event can set the job schedule', /id="eventIsSchedule"/.test(modal));
  const save = ui.slice(ui.indexOf('window.saveEvent = async function'), ui.indexOf('window.saveTask = async function'));
  ok('…which writes the lead schedule through scheduleFields', /scheduleFields\(/.test(save) && /updateDoc\(/.test(save));
  const S = require(path.join(ROOT, 'docs/pro/js/stage-gate-sheet.js'));
  ok('the stage-move sheet asks for the schedule, not a bare date', S.KIND.scheduledDate === 'schedule');
  const plan = S.planFields({ scheduledDate: '2026-12-16', scheduledStart: '08:00' }, ['scheduledDate'], {});
  ok('…pre-filled from the lead schedule', plan[0] && plan[0].value === '2026-12-16' && plan[0].start === '08:00');
  const p1 = S.buildPatch({}, 'crew_scheduled', [{ field: 'scheduledDate', kind: 'schedule', label: 'Schedule Date' }], { scheduledDate: '2026-12-16', scheduledStart: '08:00', scheduledEnd: '16:00' });
  ok('…a day, start and end time write the same fields Edit Info does', p1.ok && p1.patch.scheduledDate === '2026-12-16' && p1.patch.scheduledStart === '08:00' && p1.patch.scheduledDurationMin === 480, JSON.stringify(p1));
  const p2 = S.buildPatch({}, 'crew_scheduled', [{ field: 'scheduledDate', kind: 'schedule', label: 'Schedule Date' }], { scheduledDate: '2026-12-16' });
  ok('…a day alone still works (all day)', p2.ok && p2.patch.scheduledDate === '2026-12-16' && !('scheduledDurationMin' in p2.patch));
  const p3 = S.buildPatch({}, 'crew_scheduled', [{ field: 'scheduledDate', kind: 'schedule', label: 'Schedule Date' }], { scheduledDate: '2026-12-16', scheduledStart: '10:00', scheduledEnd: '09:00' });
  ok('…an end before the start is refused', !p3.ok);
  const p4 = S.buildPatch({}, 'crew_scheduled', [{ field: 'scheduledDate', kind: 'schedule', label: 'Schedule Date' }], { scheduledDate: '2026-12-16', scheduledEnd: '09:00' });
  ok('…an end with no start is refused', !p4.ok);
  const boot = read('docs/pro/js/customer-bootstrap.module.js');
  const tl = boot.slice(boot.indexOf('async function loadTimeline('), boot.indexOf('// Load tasks — UNIFIED store'));
  ok('the timeline shows the job schedule', /scheduledDate/.test(tl) && /formatWindow/.test(tl));
}

// ── 8. Moving forward clears the old stage's work ─────────────────────────
console.log('\n8. Old stage tasks close on a move');
{
  const C = require(path.join(ROOT, 'docs/pro/js/stage-checklist.js'));
  ok('stage-checklist exports staleStageTasks', typeof C.staleStageTasks === 'function');
  if (typeof C.staleStageTasks === 'function') {
    const tasks = [
      { id: 'a', source: 'stage_entry', stageKey: 'new', done: false },
      { id: 'b', source: 'stage_entry', stageKey: 'contract_signed', done: false },
      { id: 'c', source: 'stage_entry', stageKey: 'new', done: true },
      { id: 'd', source: 'stage_entry', stageKey: 'inspected', actionId: 'request_review', done: false },
      { id: 'e', source: 'manual', stageKey: 'new', done: false },
      { id: 'f', source: 'stage_entry', stageKey: 'inspected', deleted: true },
    ];
    const ids = C.staleStageTasks(tasks, 'contract_signed');
    ok('an open task from the stage it left closes', ids.includes('a'));
    ok('the new stage keeps its own task', !ids.includes('b'));
    ok('done, deleted and hand-made tasks are left alone', !ids.includes('c') && !ids.includes('e') && !ids.includes('f'));
    ok('the review ask stays open', !ids.includes('d'));
    ok('no stage → nothing closes', C.staleStageTasks(tasks, '').length === 0);
  }
  const src = read('docs/pro/js/stage-checklist.js');
  const on = src.slice(src.indexOf('async function onStageChange('));
  ok('every stage move runs the close first', /^[\s\S]{0,200}closeStaleStageTasks\(leadId, newStage\)/.test(on.slice(on.indexOf('{'))));
  const boot = read('docs/pro/js/customer-bootstrap.module.js');
  ok('days in stage resets to Today on a move', /daysInStageBadge[\s\S]{0,400}Today/.test(boot.slice(boot.indexOf('function _applyStageOnPage'))));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
