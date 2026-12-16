/**
 * tests/nbd-0308-scheduling-2026-12-15.test.js — the scheduling bugs Joe hit
 * on Dec 14 2026 while scheduling a siding job (record NBD-0308).
 *
 *   1. Add Event had no end time, duration, timezone, assignee or notify toggle.
 *   2. No Scheduled stage on the boards: a scheduled job sat in Installing,
 *      and "Sold" / "Scheduled" typed or imported landed in New.
 *   3. The stage-move sheet was easy to miss, a stray tap reverted the move
 *      without a word, and the stage button lost its look after a move.
 *   4. Three separate scheduling fields: now one lead schedule (scheduledDate
 *      + scheduledStart + scheduledDurationMin / scheduledEndDate), set from
 *      Edit Info, the stage-move sheet or Add Event.
 *   5. Notes said "No notes yet" and sections hung on "Loading…" because the
 *      page loaded them one after another.
 *   6. "Send portal link" texted or emailed the homeowner on one tap.
 *   7. The Jobs card kept the city the job was made with (Hamilton) after the
 *      customer's address was corrected (Fairfield Township, ZIP 45011).
 *   8. A stage move left the old stage's tasks open and overdue.
 * Most checks run the real functions (sliced or loaded in a vm) with stubs.
 *
 * Run: node tests/nbd-0308-scheduling-2026-12-15.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { sliceFn, parseTags, loadInVm, spy } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// saveEvent from customer-tasks-ui.js, run against stub fields.
function eventPage(o) {
  const ui = read('docs/pro/js/customer-tasks-ui.js');
  const val = (v) => ({ value: v });
  const els = {
    eventTitle: val('Siding install'), eventWhen: val('2026-12-16T09:00'), eventNotes: val(''),
    eventEnd: val(o.end || ''), eventAssignee: { value: o.assignee || '', selectedOptions: [{ textContent: 'Crew Lead' }] },
    eventNotify: { checked: o.notify !== false }, eventIsSchedule: { checked: !!o.schedule },
  };
  const adds = [], updates = [], toasts = [];
  const E = require(path.join(ROOT, 'docs/pro/js/lead-events.js'));
  const win = {
    _customerId: 'L1', db: {}, auth: { currentUser: { uid: 'u1', email: 'r@x.test' } },
    doc: (...a) => a.slice(1).join('/'), serverTimestamp: () => 'TS',
    getDoc: async () => ({ exists: () => false }),
    updateDoc: async (ref, d) => { updates.push([ref, d]); },
    NBDLeadEvents: { add: async (id, ev) => { adds.push([id, ev]); return 'e1'; }, scheduleFields: E.scheduleFields },
    NBDCompanyTimeZone: { current: () => 'America/New_York' },
    NBDOfflineSync: { settle: (p) => Promise.resolve(p).then(() => 'synced') },
    closeEventModal() {},
  };
  win.showToast = (m, t) => toasts.push([m, t]);
  const ctx = vm.createContext({
    window: win, console: { log() {}, warn() {}, error() {} }, Promise, Date, String, Object, Intl,
    document: { getElementById: (id) => els[id] || null, querySelector: () => null },
    showToast: (m, t) => toasts.push([m, t]), loadTimeline: async () => {},
  });
  vm.runInContext(['_taskNotify', '_taskSettle', '_taskBusy', '_evZone'].map((n) => sliceFn(ui, n)).join('\n')
    + '\nconst _taskSaving = { task: false, event: false };\n' + sliceFn(ui, 'saveEvent') + ';', ctx);
  return { win, adds, updates, toasts };
}

// _applyStageOnPage from customer-bootstrap.module.js, run against stub elements.
function applyPage() {
  const boot = read('docs/pro/js/customer-bootstrap.module.js');
  const style = () => ({});
  const els = {
    customerStage: { textContent: 'Contacted', className: 'stage-badge stage-contacted csi-stage-btn', classList: { contains(c) { return els.customerStage.className.split(' ').includes(c); } } },
    editStage: { value: 'contacted', dataset: {} },
    daysInStageBadge: { textContent: '12 days', style: style() },
    stageProgressBtn: { textContent: '', style: style() },
  };
  const loadNotes = spy(), loadTimeline = spy();
  const win = { _customerId: 'L1', loadNotes };
  const ctx = vm.createContext({ window: win, document: { getElementById: (id) => els[id] || null }, String, Date, loadTimeline, _nextStageFor: () => null });
  vm.runInContext(sliceFn(boot, '_applyStageOnPage') + '\nthis.run = _applyStageOnPage;', ctx);
  return { els, loadNotes, loadTimeline, call: (...a) => ctx.run(...a) };
}

(async () => {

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
  const form = parseTags(ui.slice(ui.indexOf('const eventModalHTML'), ui.indexOf('// Inject task modal on page load')));
  ok('the Add Event form has an end time', !!form.byId('eventEnd'));
  ok('…a duration picker', !!form.byId('eventDuration'));
  ok('…an assignee picker', !!form.byId('eventAssignee'));
  ok('…a notify toggle', !!form.byId('eventNotify') && form.byId('eventNotify').attr('type') === 'checkbox');
  ok('…and shows the time zone', !!form.byId('eventTz'));
  ok('the form adds no inline handler or new inline style', form.all.every((el) => Object.keys(el.attrs).every((k) => !/^on/.test(k)) && (!el.has('style') || el.attr('style').indexOf('margin:0;') === 0)));
  const run = eventPage({ end: '2026-12-16T15:30', assignee: 'u2', notify: false });
  await run.win.saveEvent();
  const sent = run.adds[0] && run.adds[0][1];
  ok('saveEvent sends end, assignee, notify and zone to the one writer', !!sent && sent.end === '2026-12-16T15:30' && sent.assignedTo === 'u2' && sent.assignedToName === 'Crew Lead' && sent.notify === false && sent.timeZone === 'America/New_York', JSON.stringify(sent));
  const backwards = eventPage({ end: '2026-12-16T08:00' });
  await backwards.win.saveEvent();
  ok('…and refuses an end before the start', backwards.adds.length === 0 && backwards.toasts.some(([m]) => /after the start/.test(m)));
  const html = read('docs/pro/customer.html');
  ok('the customer page loads the team roster helper before the tasks UI', html.indexOf('js/team-names.js') > -1 && html.indexOf('js/team-names.js') < html.indexOf('js/customer-tasks-ui.js'));

  // Server side needs firebase packages to load, so this one reads the text.
  const push = read('functions/push-functions.js');
  const evBlock = push.slice(push.indexOf("collectionGroup('tasks')"), push.indexOf('await Promise.allSettled(evSends)'));
  ok('the 30-minute reminder skips notify-off events and goes to the assignee', /if \(t\.notify === false\) return;[\s\S]{0,200}t\.assignedTo \|\| t\.userId/.test(evBlock));
}

// ── 3. Stage-move sheet ───────────────────────────────────────────────────
console.log('\n3. Stage-move sheet');
{
  const sheet = read('docs/pro/js/stage-gate-sheet.js');
  ok('a tap on the dimmed backdrop no longer cancels the sheet', /'<div class="sgs-backdrop"><\/div>'/.test(sheet));
  const boot = read('docs/pro/js/customer-bootstrap.module.js');
  const gate = boot.slice(boot.indexOf('const saved = await sheet.open('), boot.indexOf('// ─── Warranty-claim guard'));
  ok('a cancelled sheet says the stage did not change, and why', /if \(!saved\) \{[\s\S]*?showToast\([\s\S]*?not changed[\s\S]*?return;/.test(gate));
  const pg = applyPage();
  pg.call({ stage: 'contacted' }, 'crew_scheduled', 'Crew Scheduled');
  ok('the stage button keeps its button class after a move', pg.els.customerStage.className.split(' ').includes('csi-stage-btn') && pg.els.customerStage.textContent === 'Crew Scheduled', pg.els.customerStage.className);
  ok('…the Edit Info stage picker learns the new stage', pg.els.editStage.value === 'crew_scheduled' && pg.els.editStage.dataset.was === 'crew_scheduled');
  ok('…and the days-in-stage badge restarts', pg.els.daysInStageBadge.textContent === 'Today' && pg.els.daysInStageBadge.style.display === '');
  const closed = applyPage();
  closed.call({ stage: 'final_payment' }, 'closed', 'Closed');
  ok('…and hides on a closed job', closed.els.daysInStageBadge.style.display === 'none');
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
  const form = parseTags(ui.slice(ui.indexOf('const eventModalHTML'), ui.indexOf('// Inject task modal on page load')));
  ok('Add Event can set the job schedule', !!form.byId('eventIsSchedule'));
  const run = eventPage({ end: '2026-12-16T15:30', schedule: true });
  await run.win.saveEvent();
  const w = run.updates[0] && run.updates[0][1];
  ok('…which writes the lead schedule, not a second calendar entry', run.adds.length === 0 && !!w && w.scheduledDate === '2026-12-16' && w.scheduledStart === '09:00' && w.scheduledDurationMin === 390, JSON.stringify(run.updates));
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
  ok('the timeline shows the job schedule', /lead\.scheduledDate[\s\S]{0,600}formatWindow\(/.test(tl));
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
  const order = [];
  const rows = [
    { id: 'stage-new-call', source: 'stage_entry', stageKey: 'new', done: false },
    { id: 'stage-contract_signed-x', source: 'stage_entry', stageKey: 'contract_signed', done: false },
  ];
  const ctx = loadInVm('docs/pro/js/stage-checklist.js', {
    db: {}, CustomEvent: function (n, o) { this.type = n; this.detail = o && o.detail; },
    document: { dispatchEvent: (e) => order.push('event:' + e.type) },
    collection: (...a) => a.slice(1).join('/'), query: (r) => r, where: () => null,
    doc: (...a) => a.slice(1).join('/'),
    getDocs: async () => ({ docs: rows.map((r) => ({ id: r.id, data: () => r })) }),
    updateDoc: async (ref, d) => { order.push('close:' + ref); return d; },
    getDoc: async () => ({ exists: () => false }),
    setDoc: async (ref) => { order.push('create:' + ref); },
    serverTimestamp: () => 'TS',
    preferredActionFor: () => ({ id: 'order_materials', label: 'Order materials' }),
  });
  await ctx.window.StageChecklist.onStageChange('L1', 'new', 'contract_signed', 'cash');
  ok('a move closes the stage it left, keeps the new one, then adds the new task', order[0] === 'close:leads/L1/tasks/stage-new-call' && !order.some((x) => /close:.*contract_signed/.test(x)) && order.includes('create:leads/L1/tasks/stage-contract_signed-order_materials'), JSON.stringify(order));
  ok('…and tells the page so it can refresh', order.includes('event:nbd:stage-tasks-closed'));
}

// ── 5. Sections stop hanging on Loading / "No notes yet" ──────────────────
console.log('\n5. Customer page sections load together');
{
  const boot = read('docs/pro/js/customer-bootstrap.module.js');
  // insurance-claim.js and profit-tracker.js load after this module, so those
  // two panels wait for the page's scripts instead of riding on the old slow order.
  ok('the sections start together; the claim and profit panels wait for the page scripts', /const _pageScriptsReady = new Promise[\s\S]*?DOMContentLoaded[\s\S]*?const _sectionLoads = \[[\s\S]*?loadTimeline\(id, lead\)[\s\S]*?loadAllCustomerPhotos\(id\)[\s\S]*?loadDocuments\(id\)[\s\S]*?loadEstimates\(id\)[\s\S]*?loadNotes\(id\)[\s\S]*?\];[\s\S]*?_sectionLoads\.push\(\(async \(\) => \{\s*await _pageScriptsReady;[\s\S]*?renderCostPanel\('profitPanel', id\)[\s\S]*?renderClaimWorkflow\('insuranceClaimWorkflow', id\)[\s\S]*?_sectionLoads\.push\([\s\S]*?loadNewPortalSections\(id\)[\s\S]*?await Promise\.allSettled\(_sectionLoads\)/.test(boot));
  // The guard behind that: any section load that calls into a script customer.html
  // lists AFTER the page module has to wait for _pageScriptsReady. Derived from the
  // page itself, so the next section added to the list is checked too.
  {
    const html = read('docs/pro/customer.html');
    const afterModule = [...html.slice(html.indexOf('js/customer-bootstrap.module.js')).matchAll(/<script defer src="js\/([\w.-]+\.js)/g)].map((m) => m[1]);
    const tail = boot.slice(boot.indexOf('const _sectionLoads = ['), boot.indexOf('await Promise.allSettled(_sectionLoads)')).replace(/^\s*\/\/.*$/gm, '');
    const entries = tail.split(/\(async \(\) => /).slice(1);
    const lateCalls = [];
    entries.forEach((e) => {
      const names = [...e.matchAll(/(?:window\.|__NBD_CALL_REGISTRY\.)(\w+)\??\./g), ...e.matchAll(/(?:window\.|__NBD_CALL_REGISTRY\.)(\w+)\(/g)].map((m) => m[1]);
      const defines = (f, n) => { const t = read('docs/pro/js/' + f); return t.indexOf('window.' + n + ' =') > -1 || t.indexOf(' ' + n + ': ') > -1; };
      const late = names.filter((n) => afterModule.some((f) => defines(f, n)));
      if (late.length) lateCalls.push({ late, waits: /await _pageScriptsReady/.test(e) });
    });
    ok('the section loads that call a late script (documents, portal sections, claim, profit) are found', lateCalls.length >= 3);
    ok('every one of them waits for _pageScriptsReady: ' + JSON.stringify(lateCalls.filter((c) => !c.waits).map((c) => c.late)), lateCalls.every((c) => c.waits));
  }
  const page = parseTags(read('docs/pro/customer.html'));
  const notes = page.byId('notesList');
  ok('Notes says Loading until the read comes back, not "No notes yet"', !!notes && notes.text.indexOf('Loading notes') > -1 && notes.text.indexOf('No notes yet') === -1);
  const pg = applyPage();
  pg.call({ stage: 'contacted' }, 'inspected', 'Inspected');
  ok('a stage move re-reads Notes and the timeline', pg.loadNotes.calls.length === 1 && pg.loadNotes.calls[0][0] === 'L1' && pg.loadTimeline.calls.length === 1);
  const ui = read('docs/pro/js/customer-tasks-ui.js');
  const el = { innerHTML: 'Loading timeline...' };
  const ptCtx = vm.createContext({ window: { db: {}, doc: () => ({}), getDoc: async () => ({ exists: () => false }) }, document: { getElementById: (id) => (id === 'projectTimeline' ? el : null) }, console: { error() {} } });
  vm.runInContext(sliceFn(ui, 'loadProjectTimeline'), ptCtx);
  await ptCtx.window.loadProjectTimeline('L1');
  ok('a missing lead paints an empty project timeline, not Loading', el.innerHTML.indexOf('Loading') === -1 && el.innerHTML.indexOf('No project timeline yet') > -1, el.innerHTML);
  const ph = { innerHTML: 'Loading photos...' };
  const phCtx = vm.createContext({ window: { auth: null }, document: { getElementById: (id) => (id === 'photosByPhase' ? ph : null) }, console });
  vm.runInContext(sliceFn(ui, '_phaseEmpty') + '\n' + sliceFn(ui, 'loadPhotosByPhase') + '\nthis.run = loadPhotosByPhase;', phCtx);
  await phCtx.run('L1');
  ok('no signed-in user paints a message, not Loading photos', ph.innerHTML.indexOf('Loading') === -1 && ph.innerHTML.indexOf('Sign in again') > -1, ph.innerHTML);
}

// ── #6: the portal-link text / email waits for the rep's yes ───────────────
// Merged with main's CRM-028 (#3471), which already asks before a portal-link
// text or email goes out (nbdConfirm with who and the exact words). That one
// confirm is kept; these checks pin it from the NBD-0308 side.
console.log('\n#6 portal link send asks first');
function portalPage(answer) {
  const sms = spy(async () => ({ success: true, mode: 'platform' }));
  const email = spy(async () => ({ success: true, mode: 'platform' }));
  const asked = [];
  const toasts = [];
  const win = {
    console: { log() {}, warn() {}, error() {}, info() {} },
    setTimeout, clearTimeout, URL, Promise, encodeURIComponent,
    document: { head: { appendChild() {} }, createElement: () => ({}), getElementById: () => null },
    location: { href: '' },
    showToast: (m, k) => toasts.push([k, String(m)]),
    addEventListener() {}, dispatchEvent() {},
    _mintPortalUrl: async (id) => 'https://x.test/pro/portal.html?token=T-' + id,
    NBDComms: { sendSMS: sms, sendEmail: email },
  };
  if (answer !== undefined) win.nbdConfirm = async (m) => { asked.push(String(m)); return answer; };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(read('docs/pro/js/portal-link-helpers.js'), win, { filename: 'portal-link-helpers.js' });
  return { win, sms, email, asked, toasts, PLH: win.PortalLinkHelpers };
}
const LEAD = { id: 'L9', firstName: 'Pat', phone: '(513) 555-0100', email: 'pat@example.test' };
{
  let h = portalPage(false);
  await h.PLH.smsForLead(Object.assign({}, LEAD));
  ok('SMS: the confirm shows who and the text before anything goes', h.asked.length === 1 && h.asked[0].indexOf(LEAD.phone) > -1 && /T-L9/.test(h.asked[0]), JSON.stringify(h.asked));
  ok('SMS: No sends nothing and says so', h.sms.calls.length === 0 && h.toasts.some(([, m]) => /not sent/i.test(m)), JSON.stringify(h.toasts));
  h = portalPage(true);
  await h.PLH.smsForLead(Object.assign({}, LEAD));
  ok('SMS: Yes sends it once', h.sms.calls.length === 1);
  h = portalPage(false);
  await h.PLH.emailForLead(Object.assign({}, LEAD));
  ok('Email: No sends nothing', h.asked.length === 1 && h.email.calls.length === 0);
  h = portalPage(true);
  await h.PLH.emailForLead(Object.assign({}, LEAD));
  ok('Email: Yes sends it once with the link', h.email.calls.length === 1 && /T-L9/.test(h.email.calls[0][0].body));
}

// ── #7: the job's address follows a corrected customer address ─────────────
console.log('\n#7 job address follows the customer address');
{
  const Module = require('module');
  const stubs = {
    'firebase-functions/v2/firestore': { onDocumentWritten: (o, fn) => fn },
    'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
    'firebase-admin/firestore': { getFirestore: () => null, FieldValue: { serverTimestamp: () => ({ __ts: true }) } },
  };
  const orig = Module._load;
  Module._load = function (req) { return stubs[req] || orig.apply(this, arguments); };
  const J = require(path.join(ROOT, 'functions', 'jobs-logic.js'));
  const JM = require(path.join(ROOT, 'functions', 'jobs-mirror.js'));
  Module._load = orig;
  const OLD = '1 Test Ln, Hamilton, OH 45011';
  const NEW = '1 Test Ln, Fairfield Township, OH 45011';
  const job = { stage: 'new', origin: 'add_job', property: { address: OLD, lat: 39.3, lng: -84.5 } };
  const fp = J.propertyFollowPatch;
  ok('the job made at the old customer address moves to the corrected one', typeof fp === 'function' && fp({ address: OLD }, { address: NEW, lat: 39.31, lng: -84.51 }, job).property.address === NEW);
  ok('a job at a different property keeps its own address', fp({ address: OLD }, { address: NEW }, { origin: 'add_job', property: { address: '9 Other Rd, Mason, OH 45040' } }) === null);
  ok('the first job (built from the lead) follows even with no earlier copy of the lead', fp(null, { address: NEW }, { origin: 'lead', property: { address: OLD } }).property.address === NEW);
  ok('already in step: nothing to write (keeps the trigger loop-safe)', fp({ address: NEW }, { address: NEW, lat: 1, lng: 2 }, { origin: 'lead', property: { address: NEW, lat: 1, lng: 2 } }) === null);
  process.env.JOBS_MIRROR_ENABLED = 'true';
  const store = new Map();
  const ref = (p) => ({
    async get() { const d = store.get(p); return { exists: d !== undefined, data: () => JSON.parse(JSON.stringify(d)) }; },
    async update(patch) { Object.assign(store.get(p), JSON.parse(JSON.stringify(patch))); },
    collection: (c) => ({ doc: (id) => ref(p + '/' + c + '/' + id), get: async () => ({ docs: [] }) }),
  });
  const db = { collection: (c) => ({ doc: (id) => ref(c + '/' + id) }) };
  store.set('leads/L1', { address: NEW, activeJobId: 'j1', stage: 'new' });
  store.set('leads/L1/jobs/j1', { stage: 'new', origin: 'lead', property: { address: OLD, lat: null, lng: null } });
  await JM._internal.mirrorLead(db, 'L1', store.get('leads/L1'), { address: OLD });
  ok('the mirror trigger writes the corrected address onto the active job', store.get('leads/L1/jobs/j1').property.address === NEW, JSON.stringify(store.get('leads/L1/jobs/j1')));
  delete process.env.JOBS_MIRROR_ENABLED;
}

// ── #2: a Scheduled column and the Sold / Scheduled names ───────────────────
console.log('\n#2 Scheduled stage');
{
  const { pathToFileURL } = require('url');
  const M = await import(pathToFileURL(path.join(ROOT, 'docs/pro/js/crm-stages.js')).href);
  const spine = require(path.join(ROOT, 'functions', 'job-spine-logic.js'));
  ok('"Sold" reads as Contract Signed', M.normalizeStage('Sold') === 'contract_signed' && M.normalizeStage('sold') === 'contract_signed');
  ok('"Scheduled" and "Sold/Scheduled" read as the scheduled job stage', M.normalizeStage('Scheduled') === 'crew_scheduled' && M.normalizeStage('Sold/Scheduled') === 'crew_scheduled');
  ok('the server reads the same names the same way', spine.normalizeStageKey('Sold') === 'contract_signed' && spine.normalizeStageKey('Sold/Scheduled') === 'crew_scheduled');
  const views = { simple: M.VIEW_SIMPLE, insurance: M.VIEW_INSURANCE, cash: M.VIEW_CASH, finance: M.VIEW_FINANCE };
  const bad = Object.keys(views).filter((k) => {
    const v = views[k];
    const i = v.indexOf('crew_scheduled');
    return !(i > v.indexOf('contract_signed') && i < v.indexOf('install_in_progress'));
  });
  ok('every sales board has a Scheduled column between Contract Signed and Installing', bad.length === 0, bad.join());
  ok('a scheduled job sits in that column, not in Installing', M.resolveColumn('crew_scheduled', M.VIEW_CASH) === 'crew_scheduled');
  ok('the other job stages still fold where they did', M.resolveColumn('materials_ordered', M.VIEW_CASH) === 'install_in_progress' && M.resolveColumn('final_payment', M.VIEW_CASH) === 'closed');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
