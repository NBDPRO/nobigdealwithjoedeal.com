/**
 * tests/calendar-lost-leads-2026-12-16.test.js
 *
 * WHY THIS EXISTS
 * ───────────────
 * Bug sweep SCH-2 (2026-12-16). Moving a lead to Lost writes stage, stageRole,
 * closedAt and lostReason and clears nothing else, so a customer who booked a
 * day and then cancelled kept their scheduledDate. The crew board already
 * skips lost leads (layouts/crew.js), but every other place a job's day shows
 * up did not: the phone's .ics feed, the Google "NBD Jobs" calendar (an opaque
 * event there blocks Cal.com for that slot), the 6am morning brief, the Today
 * list and the in-CRM calendar panel. A second pass found the Schedule view's
 * 7-day busy strip (production-logic.js busyStrip) drew a lost lead's booked
 * day as a job too.
 *
 * Lost = functions/stage-roles.js isLost (the persisted stageRole wins, the
 * stage name is the fallback) on the server; the client files mirror that rule.
 * A job that is simply finished (won, closed) is history and stays.
 *
 * The homeowner portal and an adjuster meeting are NOT part of this change.
 *
 * Pure Node, no emulator. Run: node tests/calendar-lost-leads-2026-12-16.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

process.env.NBD_OWNER_UID = 'OWNER';   // google-calendar.js syncs only the platform tenant's leads

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;

const SW = require(path.join(ROOT, 'docs', 'pro', 'js', 'schedule-window.js'));
const EC = require(path.join(ROOT, 'docs', 'pro', 'js', 'schedule-ec-events.js'));
const CF = require(path.join(FN, 'calendar-feed-logic.js'));
const G = require(path.join(FN, 'google-calendar-logic.js'));
const MB = require(path.join(FN, 'morning-brief-logic.js'));
const JOBS = require(path.join(FN, 'jobs-logic.js'));

const NOW = Date.parse('2026-12-16T13:00:00Z');   // 8:00 am Wed 2026-12-16 in New York
const TODAY = '2026-12-16';

// One booked job, three ways of being lost, and the neighbours that must stay.
const base = { firstName: 'ZZ_QA', address: '1 Test St', userId: 'OWNER', companyId: 'OWNER', scheduledDate: TODAY, scheduledStart: '07:00' };
const lead = (id, last, extra) => Object.assign({}, base, { id, lastName: last }, extra);
const L = {
  open: lead('open', 'Open', { stage: 'crew_scheduled', stageRole: 'job' }),
  lostBoth: lead('lostBoth', 'LostBoth', { stage: 'lost', stageRole: 'lost', lostReason: 'went with another contractor' }),
  lostStageOnly: lead('lostStageOnly', 'LostStageOnly', { stage: 'lost' }),            // predates stageRole
  lostLegacy: lead('lostLegacy', 'LostLegacy', { stage: 'Closed Lost' }),               // legacy display name
  lostCustom: lead('lostCustom', 'LostCustom', { stage: 'dead_deal', stageRole: 'lost' }),   // tenant's own lost stage
  won: lead('won', 'Won', { stage: 'closed', stageRole: 'won', closedAt: '2026-12-10' }),    // finished job: history
  reopened: lead('reopened', 'Reopened', { stage: 'new', stageRole: 'new', lostReason: 'came back' }),
};
const WEEK = { stage: 'lost', stageRole: 'lost', scheduledDate: '', scheduledStart: undefined, scheduledWeek: '2026-12-14' };
const weekLost = lead('weekLost', 'WeekLost', WEEK);
const weekOpen = lead('weekOpen', 'WeekOpen', Object.assign({}, WEEK, { stage: 'crew_scheduled', stageRole: 'job' }));
const LOST_IDS = ['lostBoth', 'lostStageOnly', 'lostLegacy', 'lostCustom'];
const KEEP_IDS = ['open', 'won', 'reopened'];

/* ══ A. the .ics feed (functions/calendar-feed-logic.js) ═══════════ */
console.log('\nA. .ics feed — normalizeLead / normalizeLeadWeek / buildCalendar');
for (const id of LOST_IDS) ok(id + ': normalizeLead → none', CF.normalizeLead(L[id]) === null, J(CF.normalizeLead(L[id])));
for (const id of KEEP_IDS) ok(id + ': normalizeLead → still an event', !!CF.normalizeLead(L[id]));
ok('a lost week plan → none', CF.normalizeLeadWeek(weekLost) === null);
ok('an open week plan → still a Mon–Fri bar', !!CF.normalizeLeadWeek(weekOpen) && CF.normalizeLeadWeek(weekOpen).weekPlan === true);
{
  const ics = CF.buildCalendar({ appointments: [], leads: Object.values(L).concat([weekLost, weekOpen]), nowMs: NOW });
  for (const id of LOST_IDS) ok(id + ': not in the .ics', ics.indexOf('SUMMARY:ZZ_QA ' + L[id].lastName) === -1);
  ok('the lost week plan is not in the .ics', ics.indexOf('WeekLost') === -1);
  for (const id of KEEP_IDS) ok(id + ': in the .ics', ics.indexOf('SUMMARY:ZZ_QA ' + L[id].lastName) !== -1);
  ok('the open week plan is in the .ics', ics.indexOf('Week of: ZZ_QA WeekOpen') !== -1);
}
{
  // The jobs overlay: another job of a customer is the lead with that job's
  // fields laid over it, so ITS stage decides — not the customer's.
  const cust = lead('cust', 'Cust', { stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-20', scheduledStart: undefined });
  const lostJob = { id: 'jLost', title: 'Gutters', stage: 'lost', stageRole: 'lost', scheduledDate: '2026-12-21' };
  const openJob = { id: 'jOpen', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-22' };
  const view = (j) => Object.assign(JOBS.jobView(cust, j), { id: cust.id + '/' + j.id, _jobTitle: j.title });
  ok('a LOST other job does not reach the feed', CF.normalizeLead(view(lostJob)) === null);
  ok('an open other job still does', !!CF.normalizeLead(view(openJob)));
  const lostCust = Object.assign({}, cust, { stage: 'lost', stageRole: 'lost' });
  const openElsewhere = Object.assign(JOBS.jobView(lostCust, openJob), { id: 'cust/jOpen', _jobTitle: 'Fence' });
  ok('a lost customer card does not hide that customer\'s OPEN other job', !!CF.normalizeLead(openElsewhere));
}

/* ══ B. Google Jobs calendar (functions/google-calendar-logic.js) ══ */
console.log('\nB. Google calendar — desiredEventsForLead + reconcile plan');
for (const id of LOST_IDS) ok(id + ': no desired Google event', G.desiredEventsForLead(L[id]).length === 0);
for (const id of KEEP_IDS) ok(id + ': still one Google event', G.desiredEventsForLead(L[id]).length === 1);
ok('a lost week plan has no Google event', G.desiredEventsForLead(weekLost).length === 0);
ok('an open week plan keeps its free bar', G.desiredEventsForLead(weekOpen).length === 1 && G.desiredEventsForLead(weekOpen)[0].transparency === 'transparent');
{
  // The lead was booked (the event exists in Google), then moved to Lost.
  const before = G.desiredEventsForLead(Object.assign({}, L.lostBoth, { stage: 'crew_scheduled', stageRole: 'job', lostReason: undefined }));
  ok('fixture: booked and not yet lost → one event, opaque (it blocks Cal.com)', before.length === 1 && before[0].transparency === 'opaque');
  const plan = G.planSync(G.desiredEventsForLead(L.lostBoth), before);
  ok('reconcile deletes the lead\'s existing Google event once it is lost', plan.deletes.length === 1 && plan.deletes[0] === before[0].id && plan.upserts.length === 0, J(plan.deletes));
}

/* ══ C. 6am morning brief (functions/morning-brief-logic.js) ═══════ */
console.log('\nC. morning brief — collectTodayItems');
{
  const items = MB.collectTodayItems({ appointments: [], leads: Object.values(L), jobs: [], nowMs: NOW });
  const names = items.map((i) => i.name);
  for (const id of LOST_IDS) ok(id + ': not on today\'s brief', names.indexOf('ZZ_QA ' + L[id].lastName) === -1, J(names));
  for (const id of KEEP_IDS) ok(id + ': still on today\'s brief', names.indexOf('ZZ_QA ' + L[id].lastName) !== -1, J(names));
}
{
  // Another job of a customer: its own stage decides.
  const cust = lead('cust', 'Cust', { stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-20', scheduledStart: undefined, activeJobId: 'jMain' });
  const jobs = [
    { id: 'jLost', leadId: 'cust', title: 'Gutters', stage: 'lost', stageRole: 'lost', scheduledDate: TODAY },
    { id: 'jOpen', leadId: 'cust', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job', scheduledDate: TODAY },
  ];
  const items = MB.collectTodayItems({ appointments: [], leads: [cust], jobs, nowMs: NOW });
  const keys = items.map((i) => i.key);
  ok('a lost OTHER job is not on the brief', keys.indexOf('job:cust/jLost') === -1, J(keys));
  ok('an open other job still is', keys.indexOf('job:cust/jOpen') !== -1, J(keys));
}

/* ══ D. Today list (docs/pro/js/smart-calendar.js) ═════════════════ */
console.log('\nD. Today list — leadDayItems');
{
  const noop = () => {};
  const win = { addEventListener: noop, fetch: async () => { throw new Error('network disabled'); }, sessionStorage: null, CSS: { escape: (s) => s }, NBDScheduleWindow: SW };
  const ctx = { window: win, document: { addEventListener: noop, getElementById: () => null }, console, setTimeout, clearTimeout, Date, Number, Math, JSON, Array, String, Set, Promise, isFinite, Error, Intl, getComputedStyle: () => ({ display: 'none' }) };
  vm.createContext(ctx);
  vm.runInContext(read('docs/pro/js/smart-calendar.js'), ctx, { filename: 'smart-calendar.js' });
  const S = win.NBDSchedule;
  const out = S.leadDayItems(Object.values(L), TODAY, new Set());
  const timedIds = out.timed.map((t) => t.id);
  const untimedIds = out.untimed.map((u) => u.lead.id);
  const everything = timedIds.concat(untimedIds);
  for (const id of LOST_IDS) ok(id + ': not on the Today list', everything.indexOf('job:' + id) === -1 && everything.indexOf(id) === -1, J(everything));
  for (const id of KEEP_IDS) ok(id + ': still on the Today list', everything.indexOf('job:' + id) !== -1 || everything.indexOf(id) !== -1, J(everything));
  // A lost lead's adjuster meeting is not part of this change.
  const adj = S.leadDayItems([Object.assign({}, L.lostBoth, { scheduledDate: undefined, adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' })], TODAY, new Set());
  ok('(unchanged) an adjuster meeting is still listed', adj.timed.some((t) => t.id === 'adj:lostBoth'));
}

/* ══ D2. Home "Today" list (docs/pro/js/today-plan.js) ═════════════ */
// Jo's ONE Home: the Today list, the Today's Schedule widget and the Next stop
// card all read today-plan.js collectTodayItems, a port of the morning brief's
// (tests/today-plan-2026-10-03.test.js pins "same rows, same order"). It has to
// drop a lost job exactly as the brief does, or the two lists disagree.
console.log('\nD2. Home Today list — today-plan.js collectTodayItems, same rows as the morning brief');
{
  const TP = require(path.join(ROOT, 'docs', 'pro', 'js', 'today-plan.js'));
  const rows = (xs) => xs.map((i) => [i.key, i.leadId, i.jobId, i.name, i.timeLabel, i.allDay, i.sortMs].join('|'));
  const keysOf = (xs) => xs.map((i) => i.key);
  const today = (o) => TP.collectTodayItems(Object.assign({ appointments: [], jobs: [], nowMs: NOW }, o), { SW });
  const brief = (o) => MB.collectTodayItems(Object.assign({ appointments: [], jobs: [], nowMs: NOW }, o));
  const same = (name, o) => {
    const a = rows(brief(o)), b = rows(today(o));
    ok(name, J(a) === J(b), '\n    brief: ' + a.join(' ; ') + '\n    today: ' + b.join(' ; '));
  };

  const all = Object.values(L);
  const keys = keysOf(today({ leads: all }));
  for (const id of LOST_IDS) ok(id + ': not on the Home Today list', keys.indexOf('job:' + id + '/-') === -1, J(keys));
  for (const id of KEEP_IDS) ok(id + ': still on the Home Today list', keys.indexOf('job:' + id + '/-') !== -1, J(keys));
  same('the Home Today list and the morning brief agree on every lead (lost and kept)', { leads: all });

  // Another job of a customer: its own stage decides, not the customer's.
  const cust = lead('cust', 'Cust', { stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-20', scheduledStart: undefined, activeJobId: 'jMain' });
  const jobs = [
    { id: 'jLost', leadId: 'cust', title: 'Gutters', stage: 'lost', stageRole: 'lost', scheduledDate: TODAY },
    { id: 'jOpen', leadId: 'cust', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job', scheduledDate: TODAY },
  ];
  const jk = keysOf(today({ leads: [cust], jobs }));
  ok('a lost OTHER job is not on the Home Today list', jk.indexOf('job:cust/jLost') === -1, J(jk));
  ok('an open other job still is', jk.indexOf('job:cust/jOpen') !== -1, J(jk));
  same('…and the Home Today list matches the brief for other jobs', { leads: [cust], jobs });

  // The client holds the customer's own _stageKey / _stageRole on every lead it
  // loads; an other job's view is laid over that copy, so it must not borrow them.
  const lostCust = Object.assign({}, cust, { stage: 'lost', stageRole: 'lost', _stageKey: 'lost', _stageRole: 'lost' });
  const jk2 = keysOf(today({ leads: [lostCust], jobs }));
  ok('a lost customer card does not hide that customer\'s OPEN other job', jk2.indexOf('job:cust/jOpen') !== -1 && jk2.indexOf('job:cust/jLost') === -1, J(jk2));
  same('…same rows as the brief', { leads: [lostCust], jobs });
  const keptCust = Object.assign({}, cust, { _stageKey: 'crew_scheduled', _stageRole: 'job' });
  const noStageJob = [{ id: 'jBare', leadId: 'cust', title: 'Deck', scheduledDate: TODAY }];
  ok('an other job with no stage of its own is not lost', keysOf(today({ leads: [keptCust], jobs: noStageJob })).indexOf('job:cust/jBare') !== -1);

  // A client lead carries _stageKey (the normalised key) as well as its raw stage.
  const clientLost = lead('clientLost', 'ClientLost', { stage: 'Closed Lost', _stageKey: 'lost', _stageRole: 'lost' });
  ok('a client lead with _stageKey lost is off the list', keysOf(today({ leads: [clientLost] })).indexOf('job:clientLost/-') === -1);

  // (unchanged) a lost lead's appointment and adjuster meeting are still listed.
  const lostBooked = lead('lostBooked', 'LostBooked', { stage: 'lost', stageRole: 'lost', adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' });
  const appt = { id: 'a1', startTime: '2026-12-16T15:00:00Z', endTime: '2026-12-16T16:00:00Z', title: 'Free roof inspection', leadId: 'lostBooked' };
  const ak = keysOf(today({ leads: [lostBooked], appointments: [appt] }));
  ok('(unchanged) a lost lead\'s booked appointment and adjuster meeting are still listed', ak.indexOf('appt:a1') !== -1 && ak.indexOf('adj:lostBooked/-') !== -1, J(ak));
  same('…same rows as the brief', { leads: [lostBooked], appointments: [appt] });
}

/* ══ E. in-CRM calendar panel (docs/pro/js/schedule-ec-events.js) ══ */
console.log('\nE. calendar panel — leadEvent, same answer as the feed');
for (const id of LOST_IDS) ok(id + ': no board event', EC.leadEvent(L[id]) === null);
for (const id of KEEP_IDS) ok(id + ': still a board event', !!EC.leadEvent(L[id]));
ok('a lost week plan → no board event', EC.leadEvent(weekLost) === null);
ok('an open week plan → still a board bar', !!EC.leadEvent(weekOpen) && EC.leadEvent(weekOpen).extendedProps.kind === 'week');
for (const d of Object.values(L).concat([weekLost, weekOpen])) {
  const feed = CF.normalizeLead(d) || CF.normalizeLeadWeek(d);
  ok(d.id + ': the board and the feed agree on whether it exists', (EC.leadEvent(d) === null) === (feed === null));
}

/* ══ E2. the Schedule view's 7-day busy strip (docs/pro/js/production-logic.js) ══ */
// production.js renderSchedExtras hands every lead to busyStrip, which shades
// the day's hourly cells 'job', counts it in day.jobs (the "🔨 N" note under
// the day) and names it in the cell titles. A lost lead's booked day was drawn
// as a job there.
console.log('\nE2. 7-day busy strip — busyStrip, same answer as the feed');
{
  const PL = require(path.join(ROOT, 'docs', 'pro', 'js', 'production-logic.js'));
  const DAY = '2026-12-17';
  const strip = (leads, days) => PL.busyStrip({ today: TODAY, days: days || 7, blocks: [], orders: [], leads });
  const dayOf = (leads, ymd) => strip(leads).find((d) => d.date === ymd);
  const shaded = (d) => d.cells.filter((c) => c.kind === 'job').length;
  const booked = (id, extra) => lead(id, id, Object.assign({}, extra, { scheduledDate: DAY, scheduledStart: '09:00', scheduledDurationMin: 120 }));

  // The reviewer's repro: one lost lead booked on 2026-12-17.
  const repro = dayOf([lead('a', 'Lost', { firstName: 'ZZ_QA', scheduledDate: DAY, scheduledStart: undefined, stage: 'lost', stageRole: 'lost' })], DAY);
  ok('a lost lead booked on the day: no job is listed for that day', repro.jobs.length === 0, J(repro.jobs));
  ok('...and no cell is shaded as a job', shaded(repro) === 0, repro.cells.map((c) => c.kind[0]).join(''));

  for (const id of LOST_IDS) {
    const d = dayOf([booked(id, L[id])], DAY);
    ok(id + ': not on the strip (no job, no shaded hour, no title)', d.jobs.length === 0 && shaded(d) === 0 && d.cells.every((c) => c.titles.length === 0), J(d.jobs));
  }
  for (const id of KEEP_IDS) {
    const d = dayOf([booked(id, L[id])], DAY);
    ok(id + ': still on the strip', d.jobs.length === 1 && d.jobs[0].id === id && shaded(d) === 2, J(d.jobs) + ' ' + shaded(d));
  }

  // A lost lead among open ones: only it goes, and the neighbour's note and shading stay.
  const mixed = dayOf([booked('lostBoth', L.lostBoth), booked('open', L.open)], DAY);
  ok('lost and open on the same day: only the open one is listed', J(mixed.jobs.map((j) => j.id)) === J(['open']), J(mixed.jobs));

  // A multi-day project runs start..end; once lost, none of its days is drawn.
  const proj = (extra) => lead('proj', 'Proj', Object.assign({ scheduledDate: TODAY, scheduledEndDate: '2026-12-18', scheduledStart: undefined }, extra));
  const projDays = (extra) => strip([proj(extra)], 4).map((d) => d.jobs.length).join('');
  ok('a lost multi-day project is on none of its days', projDays({ stage: 'lost', stageRole: 'lost' }) === '0000', projDays({ stage: 'lost', stageRole: 'lost' }));
  ok('an open multi-day project is on every one of its days', projDays({ stage: 'crew_scheduled', stageRole: 'job' }) === '1110', projDays({ stage: 'crew_scheduled', stageRole: 'job' }));

  // Google busy and a delivery are not leads: they are not part of this change.
  const withBlock = PL.busyStrip({ today: TODAY, days: 2, leads: [booked('lostBoth', L.lostBoth)], orders: [{ deliveryDate: DAY, store: 'HD' }],
    blocks: [{ startMs: SW.localToUtcMs(DAY, '13:00'), endMs: SW.localToUtcMs(DAY, '14:00'), titles: ['Dentist'] }] }).find((d) => d.date === DAY);
  ok('(unchanged) Google busy and a delivery day still show on that day', withBlock.deliveries.length === 1 && withBlock.cells.some((c) => c.kind === 'busy') && shaded(withBlock) === 0);
}

/* ══ E3. the rest of production-logic.js: tomorrow's installs, and who the crew is double-booked with ══ */
// tomorrowInstalls already skipped a lead whose stage KEY is "lost", but not a
// tenant's own lost stage (stageRole lost) nor the legacy "Closed Lost" name, so a
// cancelled customer still got a 💬 Text "see you tomorrow" row. subConflicts
// warned "⚠ <sub> is already on <cancelled customer>" for a job that is off.
console.log('\nE3. tomorrow\'s installs and sub double-booking — production-logic.js');
{
  const PL = require(path.join(ROOT, 'docs', 'pro', 'js', 'production-logic.js'));
  const TOMORROW = '2026-12-17';
  const ctx = { repName: 'Pat', companyName: 'Test Roofing Co' };
  const tomorrow = (leads) => PL.tomorrowInstalls(leads, TODAY, ctx).map((r) => r.id);
  const due = (id, extra) => lead(id, id, Object.assign({}, extra, { scheduledDate: TOMORROW, scheduledStart: '09:00' }));
  for (const id of LOST_IDS) ok(id + ': no "tomorrow\'s installs" row (so no Text button)', tomorrow([due(id, L[id])]).indexOf(id) === -1, J(tomorrow([due(id, L[id])])));
  // A lead the client has already normalised carries _stageKey beside its raw stage.
  ok('a client lead with _stageKey lost: no row', tomorrow([due('ck', { stage: 'Closed Lost', _stageKey: 'lost', _stageRole: 'lost' })]).length === 0);
  // In-tab moves: the lead book is not live, and crm-pipeline moveCard rewrites stage, _stageKey and
  // _stageRole but never the persisted stageRole. The in-memory role wins (numbers-logic roleOf does the
  // same), or the customer-facing "see you tomorrow" list is wrong until the next page load. Main read
  // _stageKey and was right in-tab; reading stageRole first alone would have regressed both directions.
  ok('just dragged to Lost (_stageRole lost, persisted stageRole still job): no row', tomorrow([due('dragLost', { stage: 'lost', _stageKey: 'lost', _stageRole: 'lost', stageRole: 'job' })]).length === 0);
  ok('just reopened from Lost (_stageRole new, persisted stageRole still lost): a row', tomorrow([due('reopen', { stage: 'new', _stageKey: 'new', _stageRole: 'new', stageRole: 'lost' })]).indexOf('reopen') !== -1);
  for (const id of ['open', 'reopened']) ok(id + ': still a "tomorrow\'s installs" row', tomorrow([due(id, L[id])]).indexOf(id) !== -1, J(tomorrow([due(id, L[id])])));
  ok('(unchanged) a finished job (closed) is not an install tomorrow', tomorrow([due('won', L.won)]).length === 0);

  // Sub double-booking: a lost job frees the sub.
  const range = { start: TOMORROW, end: TOMORROW };
  const withSub = (id, extra) => due(id, Object.assign({ subId: 'S1' }, extra));
  const hits = (leads) => PL.subConflicts(leads, 'S1', range, 'me').map((h) => h.id);
  for (const id of LOST_IDS) ok(id + ': the sub is not "already on" a lost job', hits([withSub(id, L[id])]).indexOf(id) === -1, J(hits([withSub(id, L[id])])));
  for (const id of KEEP_IDS) ok(id + ': the sub is still "already on" an open or finished job that day', hits([withSub(id, L[id])]).indexOf(id) !== -1, J(hits([withSub(id, L[id])])));
  const warn = PL.subWarnings({ id: 'S1', name: 'Crew A', certExpires: '2027-12-31' }, range, [withSub('lostBoth', L.lostBoth)], 'me', TODAY);
  ok('subWarnings carries no double-booking line for a lost job', !warn.some((w) => /already on/.test(w)), J(warn));
}

/* ══ F. one definition of lost ═════════════════════════════════════ */
console.log('\nF. the client files and the server agree on what is lost (stage-roles.js isLost)');
{
  const SR = require(path.join(FN, 'stage-roles.js'));
  const TPF = require(path.join(ROOT, 'docs', 'pro', 'js', 'today-plan.js'));
  const PLF = require(path.join(ROOT, 'docs', 'pro', 'js', 'production-logic.js'));
  const noop = () => {};
  const win = { addEventListener: noop, fetch: async () => { throw new Error('network disabled'); }, sessionStorage: null, CSS: { escape: (s) => s }, NBDScheduleWindow: SW };
  const ctx = { window: win, document: { addEventListener: noop, getElementById: () => null }, console, setTimeout, clearTimeout, Date, Number, Math, JSON, Array, String, Set, Promise, isFinite, Error, Intl, getComputedStyle: () => ({ display: 'none' }) };
  vm.createContext(ctx);
  vm.runInContext(read('docs/pro/js/smart-calendar.js'), ctx, { filename: 'smart-calendar.js' });
  const stages = ['lost', 'Lost', 'LOST', ' lost ', 'Closed Lost', 'closed lost', 'closed_lost', 'new', 'New Lead', 'crew_scheduled', 'closed', 'Closed Won', 'dead_deal', '', undefined];
  const roles = [undefined, '', 'lost', 'won', 'job', 'active', 'new', 'bogus'];
  let cells = 0, lostCells = 0;
  const wrong = [];
  for (const stage of stages) for (const stageRole of roles) {
    const d = { id: 'g', firstName: 'Grid', scheduledDate: TODAY, scheduledStart: '07:00', stage, stageRole };
    const lost = SR.isLost(d);
    const board = EC.leadEvent(d) === null;
    const today = ctx.window.NBDSchedule.leadDayItems([d], TODAY, new Set());
    const listed = today.timed.length + today.untimed.length > 0;
    const feed = CF.normalizeLead(d) === null;
    const home = TPF.collectTodayItems({ appointments: [], leads: [d], jobs: [], nowMs: NOW }, { SW }).some((i) => i.source === 'job');
    const strip = PLF.busyStrip({ today: TODAY, days: 1, blocks: [], orders: [], leads: [d] })[0].jobs.length === 0;
    const dT = Object.assign({}, d, { scheduledDate: '2026-12-17', subId: 'S1' });
    const closed = String(d._stageKey || d.stage || '').trim().toLowerCase() === 'closed';   // tomorrow's installs also drops a finished job
    const tomorrowOff = PLF.tomorrowInstalls([dT], TODAY, { repName: 'Pat', companyName: 'Test Roofing Co' }).length === 0;
    const subFree = PLF.subConflicts([dT], 'S1', { start: '2026-12-17', end: '2026-12-17' }, 'me').length === 0;
    cells++; if (lost) lostCells++;
    if (board !== lost || listed === lost || feed !== lost || home === lost || strip !== lost || tomorrowOff !== (lost || closed) || subFree !== lost) wrong.push(J({ stage, stageRole, lost, board, listed, feed, home, strip, tomorrowOff, subFree }));
  }
  ok('every stage × stageRole combination: board, Today list, Home Today list, busy strip, tomorrow installs, sub double-booking and feed all follow isLost (' + cells + ' cases, ' + lostCells + ' lost)', wrong.length === 0, wrong.slice(0, 3).join(' | '));

  // F2. In-memory leads. window._leads is not live (it reloads on page load or tab re-show), and
  // crm-pipeline.js moveCard rewrites stage, _stageKey and _stageRole on a drag but never the persisted
  // stageRole. So right after a drag the in-memory role (_stageRole) is the truth and stageRole is stale.
  // numbers-logic.js roleOf (the repo's client definition) reads _stageRole || stageRole; every mirror here
  // has to agree with it, in both directions. The server never sees _stageRole, so the grid above is
  // untouched.
  const NL = require(path.join(ROOT, 'docs', 'pro', 'js', 'numbers-logic.js'));
  const shapes = [
    ['just dragged to Lost (stageRole still job)',               { stage: 'lost', _stageKey: 'lost', _stageRole: 'lost', stageRole: 'job' }, true],
    ['just dragged to Lost (stageRole still new)',               { stage: 'lost', _stageKey: 'lost', _stageRole: 'lost', stageRole: 'new' }, true],
    ['just dragged to Lost (no stageRole yet)',                  { stage: 'lost', _stageKey: 'lost', _stageRole: 'lost' }, true],
    ['just reopened from Lost (stageRole still lost)',           { stage: 'new', _stageKey: 'new', _stageRole: 'new', stageRole: 'lost' }, false],
    ['just reopened from Lost to a job stage',                   { stage: 'crew_scheduled', _stageKey: 'crew_scheduled', _stageRole: 'job', stageRole: 'lost' }, false],
    ['just dragged to a tenant\'s own lost stage (no stageRole)', { stage: 'dead_deal', _stageKey: 'dead_deal', _stageRole: 'lost' }, true],
    ['just dragged out of a tenant\'s own lost stage',           { stage: 'custom_review', _stageKey: 'custom_review', _stageRole: 'active', stageRole: 'lost' }, false],
    ['loaded as lost (both agree)',                              { stage: 'lost', _stageKey: 'lost', _stageRole: 'lost', stageRole: 'lost' }, true],
    ['loaded as open (both agree)',                              { stage: 'crew_scheduled', _stageKey: 'crew_scheduled', _stageRole: 'job', stageRole: 'job' }, false],
  ];
  const wrongShapes = [];
  for (const [name, extra, expectLost] of shapes) {
    const d = Object.assign({ id: 'g', firstName: 'Grid', scheduledDate: TODAY, scheduledStart: '07:00' }, extra);
    const dT = Object.assign({}, d, { scheduledDate: '2026-12-17', subId: 'S1' });
    const seen = {
      numbers: NL.isLostLead(d) === expectLost,
      board: (EC.leadEvent(d) === null) === expectLost,
      listed: (() => { const t = ctx.window.NBDSchedule.leadDayItems([d], TODAY, new Set()); return (t.timed.length + t.untimed.length > 0) === !expectLost; })(),
      home: TPF.collectTodayItems({ appointments: [], leads: [d], jobs: [], nowMs: NOW }, { SW }).some((i) => i.source === 'job') === !expectLost,
      strip: (PLF.busyStrip({ today: TODAY, days: 1, blocks: [], orders: [], leads: [d] })[0].jobs.length === 0) === expectLost,
      tomorrow: (PLF.tomorrowInstalls([dT], TODAY, { repName: 'Pat', companyName: 'Test Roofing Co' }).length === 0) === expectLost,
      subFree: (PLF.subConflicts([dT], 'S1', { start: '2026-12-17', end: '2026-12-17' }, 'me').length === 0) === expectLost,
    };
    const bad = Object.keys(seen).filter((k) => !seen[k]);
    if (bad.length) wrongShapes.push(name + ': ' + bad.join(','));
  }
  ok('in-memory leads (stage moved in this tab, persisted stageRole stale): board, Today list, Home Today list, busy strip, tomorrow installs and sub double-booking follow the in-memory role, as numbers-logic does (' + shapes.length + ' shapes)', wrongShapes.length === 0, wrongShapes.join(' | '));

  // An OTHER job's view is laid over its customer's lead, so the customer's _stageRole (copied in by
  // jobView) must never decide that job, in either direction; only the job's own stage and stageRole do.
  const custMem = lead('custMem', 'CustMem', { stage: 'crew_scheduled', stageRole: 'job', _stageKey: 'crew_scheduled', _stageRole: 'job', scheduledDate: '2026-12-20', scheduledStart: undefined, activeJobId: 'jMain' });
  const otherJobs = [
    { id: 'jLostOwn', leadId: 'custMem', title: 'Gutters', stage: 'lost', stageRole: 'lost', scheduledDate: TODAY },
    { id: 'jLostName', leadId: 'custMem', title: 'Siding', stage: 'Closed Lost', scheduledDate: TODAY },
    { id: 'jOpenOwn', leadId: 'custMem', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job', scheduledDate: TODAY },
  ];
  const keyList = (c) => TPF.collectTodayItems({ appointments: [], leads: [c], jobs: otherJobs, nowMs: NOW }, { SW }).map((i) => i.key);
  const k1 = keyList(custMem);
  ok('other jobs: the customer\'s open _stageRole does not rescue a lost other job (by its own stageRole or its own stage name)', k1.indexOf('job:custMem/jLostOwn') === -1 && k1.indexOf('job:custMem/jLostName') === -1 && k1.indexOf('job:custMem/jOpenOwn') !== -1, J(k1));
  const k2 = keyList(Object.assign({}, custMem, { stage: 'lost', _stageKey: 'lost', _stageRole: 'lost' }));   // customer card just dragged to Lost, stageRole stale
  ok('other jobs: a customer card just dragged to Lost does not hide that customer\'s open other job', k2.indexOf('job:custMem/jOpenOwn') !== -1 && k2.indexOf('job:custMem/jLostOwn') === -1, J(k2));
}

/* ══ G. the real Google sync removes a lead's event once it is lost ═ */
function fakeGoogle() {
  const g = { events: {} };
  const err = (code) => Object.assign(new Error('HTTP ' + code), { code });
  g.client = {
    email: async () => 'svc@example.test',
    request: async ({ url, method, data, params }) => {
      const p = url.replace('https://www.googleapis.com/calendar/v3', '');
      let m;
      if ((m = /^\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(p))) {
        const key = decodeURIComponent(m[1]) + '|' + m[2];
        if (method === 'PUT') { if (!g.events[key]) throw err(404); g.events[key] = Object.assign({}, data); return { data }; }
        if (method === 'DELETE') { if (!g.events[key] || g.events[key].status === 'cancelled') throw err(410); g.events[key] = Object.assign({}, g.events[key], { status: 'cancelled' }); return { data: {} }; }
      }
      if ((m = /^\/calendars\/([^/]+)\/events$/.exec(p))) {
        const cal = decodeURIComponent(m[1]);
        if (method === 'POST') { g.events[cal + '|' + data.id] = Object.assign({}, data); return { data }; }
        if (method === 'GET') {
          const items = Object.entries(g.events).filter(([k, e]) => k.startsWith(cal + '|') && e.status !== 'cancelled'
            && (!params || !params.privateExtendedProperty || (e.extendedProperties && e.extendedProperties.private && e.extendedProperties.private.nbdManaged === '1'))).map(([, e]) => e);
          return { data: { items } };
        }
      }
      throw new Error('unexpected ' + method + ' ' + p);
    },
  };
  g.live = (cal) => Object.entries(g.events).filter(([k, e]) => k.startsWith(cal + '|') && e.status !== 'cancelled').map(([, e]) => e);
  return g;
}

(async () => {
  console.log('\nG. google-calendar.js syncLead — a booked lead that is then lost loses its Google event');
  const GC = require(path.join(FN, 'google-calendar.js'));
  GC._internal.setWeather(async () => null);
  const g = fakeGoogle();
  GC._internal.setClient(g.client);
  const { id: _openId, ...booked } = L.open;   // the sync adds the lead id itself
  await GC._internal.syncLead('cal', 'L1', booked);
  ok('booked: one opaque event is on the NBD Jobs calendar (it blocks Cal.com)', g.live('cal').length === 1 && g.live('cal')[0].transparency === 'opaque', J(g.live('cal').map((e) => e.summary)));
  const lostNow = Object.assign({}, booked, { stage: 'lost', stageRole: 'lost', closedAt: '2026-12-16', lostReason: 'went with another contractor' });
  const r = await GC._internal.syncLead('cal', 'L1', lostNow);
  ok('moved to Lost: the sync deletes that event', g.live('cal').length === 0 && r.removed === 1 && r.upserted === 0, J(r));
  await GC._internal.syncLead('cal', 'L1', Object.assign({}, lostNow, { stage: 'new', stageRole: 'new', lostReason: undefined }));
  ok('moved back out of Lost: the event comes back', g.live('cal').length === 1);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
