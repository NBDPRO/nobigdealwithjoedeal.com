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
 * An ADJUSTER MEETING of a lost lead comes off the same surfaces (Joe,
 * 2026-12-20, "Yes, drop them too": a timed meeting is an opaque Google event
 * that can block a Cal.com slot for a cancelled customer): sections A2, B2, C2,
 * D, D2, E, F and G below. The homeowner portal is NOT part of this change.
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

// Adjuster meetings (Joe, 2026-12-20): the same leads with NO job day, only a timed meeting today, so the
// job rule cannot be what hides or shows it. AD_DAYLESS is the all-day variant (no start time).
const asAdj = (d, extra) => Object.assign({}, d, { scheduledDate: undefined, scheduledStart: undefined, adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00',
  adjusterName: 'Pat Adjuster', adjusterPhone: '555-0142', insCarrier: 'Example Mutual', claimNumber: 'CL-555' }, extra);
const AD = {}, AD_DAYLESS = {};
for (const id of Object.keys(L)) { AD[id] = asAdj(L[id]); AD_DAYLESS[id] = asAdj(L[id], { adjusterMeetingStart: undefined }); }
const adjTitle = (id) => 'Adjuster meeting · ZZ_QA ' + L[id].lastName;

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

/* ══ A2. the .ics feed: the adjuster meeting of a lost lead (Joe, 2026-12-20) ══ */
console.log('\nA2. .ics feed — normalizeAdjusterMeeting / buildCalendar');
for (const id of LOST_IDS) ok(id + ': normalizeAdjusterMeeting → none', CF.normalizeAdjusterMeeting(AD[id]) === null, J(CF.normalizeAdjusterMeeting(AD[id])));
for (const id of LOST_IDS) ok(id + ': an all-day meeting → none too', CF.normalizeAdjusterMeeting(AD_DAYLESS[id]) === null);
for (const id of KEEP_IDS) ok(id + ': normalizeAdjusterMeeting → still an event', !!CF.normalizeAdjusterMeeting(AD[id]));
{
  const ics = CF.buildCalendar({ appointments: [], leads: Object.values(AD), nowMs: NOW });
  for (const id of LOST_IDS) ok(id + ': its adjuster meeting is not in the .ics', ics.indexOf(adjTitle(id)) === -1 && ics.indexOf('UID:adj-' + id + '@') === -1);
  for (const id of KEEP_IDS) ok(id + ': its adjuster meeting is in the .ics (won is history and stays)', ics.indexOf(adjTitle(id)) !== -1);
  // A lost lead with BOTH a job day and a meeting: neither shows. The open one shows both.
  const both = (id) => Object.assign({}, L[id], { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' });
  const icsBoth = CF.buildCalendar({ appointments: [], leads: [both('lostBoth'), both('open')], nowMs: NOW });
  ok('a lost lead with a job day and a meeting: neither is in the .ics', icsBoth.indexOf('LostBoth') === -1);
  ok('an open lead with a job day and a meeting: both are', icsBoth.indexOf('SUMMARY:ZZ_QA Open') !== -1 && icsBoth.indexOf(adjTitle('open')) !== -1);
  // A lost lead's week plan and its meeting go together.
  const wk = Object.assign({}, weekLost, { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' });
  ok('a lost lead planned to a week, with a meeting: neither is in the .ics', CF.buildCalendar({ appointments: [], leads: [wk], nowMs: NOW }).indexOf('WeekLost') === -1);
  // A non-lost lead's meeting is byte for byte what it was (golden taken from the code before this change).
  const GOLDEN = [
    'BEGIN:VEVENT', 'UID:adj-won@nobigdealwithjoedeal.com', 'DTSTAMP:20261216T130000Z', 'DTSTART;VALUE=DATE:20261216', 'DTEND;VALUE=DATE:20261217',
    'SUMMARY:Adjuster meeting · ZZ_QA Won', 'LOCATION:1 Test St', 'DESCRIPTION:Adjuster: Pat Adjuster\\nAdjuster phone: 555-0142\\nCarrier: Exam', ' ple Mutual\\nClaim #: CL-555',
    'TRANSP:TRANSPARENT', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:adj-open@nobigdealwithjoedeal.com', 'DTSTAMP:20261216T130000Z', 'DTSTART:20261216T150000Z', 'DTEND:20261216T160000Z',
    'SUMMARY:Adjuster meeting · ZZ_QA Open', 'LOCATION:1 Test St', 'DESCRIPTION:Adjuster: Pat Adjuster\\nAdjuster phone: 555-0142\\nCarrier: Exam', ' ple Mutual\\nClaim #: CL-555',
    'END:VEVENT',
  ].join('\r\n');
  const gold = CF.buildCalendar({ appointments: [], leads: [AD.open, AD_DAYLESS.won], nowMs: NOW });
  ok('a non-lost lead\'s adjuster meeting (timed and all-day) is byte for byte unchanged', gold.indexOf(GOLDEN) !== -1);
}
{
  // The jobs overlay: another job of a customer is the lead with that job's fields laid over it, so ITS stage
  // decides whether ITS meeting shows, never the customer's.
  const cust = lead('cust', 'Cust', { stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-20', scheduledStart: undefined });
  const mtg = { adjusterMeetingDate: '2026-12-21', adjusterMeetingStart: '10:00' };
  const lostJob = Object.assign({ id: 'jLost', title: 'Gutters', stage: 'lost', stageRole: 'lost' }, mtg);
  const openJob = Object.assign({ id: 'jOpen', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job' }, mtg);
  const view = (c, j) => Object.assign(JOBS.jobView(c, j), { id: c.id + '/' + j.id, _jobTitle: j.title });
  ok('a LOST other job\'s adjuster meeting does not reach the feed', CF.normalizeAdjusterMeeting(view(cust, lostJob)) === null);
  ok('an open other job\'s adjuster meeting still does', !!CF.normalizeAdjusterMeeting(view(cust, openJob)));
  const lostCust = Object.assign({}, cust, { stage: 'lost', stageRole: 'lost' });
  ok('a lost customer card does not hide that customer\'s OPEN other job\'s meeting', !!CF.normalizeAdjusterMeeting(view(lostCust, openJob)));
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

/* ══ B2. Google Jobs calendar: the adjuster meeting of a lost lead (Joe, 2026-12-20) ══ */
// A timed meeting is an OPAQUE Google event, so for a cancelled customer it can still block a Cal.com slot.
console.log('\nB2. Google calendar — the adjuster meeting of a lost lead');
for (const id of LOST_IDS) ok(id + ': no desired Google event for its meeting', G.desiredEventsForLead(AD[id]).length === 0);
for (const id of LOST_IDS) ok(id + ': nor for an all-day meeting', G.desiredEventsForLead(AD_DAYLESS[id]).length === 0);
for (const id of KEEP_IDS) ok(id + ': its meeting is still one Google event', G.desiredEventsForLead(AD[id]).length === 1);
ok('a timed meeting is opaque (it blocks Cal.com) and an all-day one is free, for a non-lost lead', G.desiredEventsForLead(AD.open)[0].transparency === 'opaque' && G.desiredEventsForLead(AD_DAYLESS.open)[0].transparency === 'transparent');
{
  const both = (id) => Object.assign({}, L[id], { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' });
  ok('a lost lead with a job day and a meeting: no Google events at all', G.desiredEventsForLead(both('lostBoth')).length === 0);
  ok('an open lead with a job day and a meeting: both', G.desiredEventsForLead(both('open')).length === 2);
  ok('a lost week plan with a meeting: no Google events', G.desiredEventsForLead(Object.assign({}, weekLost, { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' })).length === 0);

  // The lead had a job and a timed meeting (both events exist in Google), then moved to Lost: the sync deletes both.
  const openBoth = Object.assign({}, both('lostBoth'), { stage: 'crew_scheduled', stageRole: 'job', lostReason: undefined });
  const before = G.desiredEventsForLead(openBoth);
  ok('fixture: booked and not yet lost → a job event and a meeting event, both opaque', before.length === 2 && before.every((e) => e.transparency === 'opaque'), J(before.map((e) => e.id)));
  const plan = G.planSync(G.desiredEventsForLead(both('lostBoth')), before);
  ok('reconcile deletes the lead\'s existing meeting event (and its job event) once it is lost', plan.deletes.length === 2 && plan.upserts.length === 0 && before.every((e) => plan.deletes.indexOf(e.id) !== -1), J(plan.deletes));
  const planBack = G.planSync(G.desiredEventsForLead(openBoth), []);
  ok('moved back out of Lost: both events come back', planBack.upserts.length === 2 && planBack.deletes.length === 0);

  // Another job of a customer: ITS stage decides whether ITS meeting is in Google.
  const cust = lead('cust', 'Cust', { stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-20', scheduledStart: undefined, activeJobId: 'jMain' });
  const mtg = { adjusterMeetingDate: '2026-12-21', adjusterMeetingStart: '10:00' };
  const lostJob = Object.assign({ id: 'jLost', title: 'Gutters', stage: 'lost', stageRole: 'lost' }, mtg);
  const openJob = Object.assign({ id: 'jOpen', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job' }, mtg);
  ok('a LOST other job\'s meeting has no Google event', G.desiredEventsForJob(cust, lostJob).length === 0);
  ok('an open other job\'s meeting does', G.desiredEventsForJob(cust, openJob).length === 1);
  ok('a lost customer card does not hide that customer\'s OPEN other job\'s meeting', G.desiredEventsForJob(Object.assign({}, cust, { stage: 'lost', stageRole: 'lost' }), openJob).length === 1);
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

/* ══ C2. 6am morning brief: the adjuster meeting of a lost lead (Joe, 2026-12-20) ══ */
console.log('\nC2. morning brief — the adjuster meeting of a lost lead');
{
  const keys = MB.collectTodayItems({ appointments: [], leads: Object.values(AD), jobs: [], nowMs: NOW }).map((i) => i.key);
  for (const id of LOST_IDS) ok(id + ': its meeting is not on today\'s brief', keys.indexOf('adj:' + id + '/-') === -1, J(keys));
  for (const id of KEEP_IDS) ok(id + ': its meeting is still on today\'s brief', keys.indexOf('adj:' + id + '/-') !== -1, J(keys));
  const dayless = MB.collectTodayItems({ appointments: [], leads: Object.values(AD_DAYLESS), jobs: [], nowMs: NOW }).map((i) => i.key);
  ok('an all-day meeting follows the same rule', LOST_IDS.every((id) => dayless.indexOf('adj:' + id + '/-') === -1) && KEEP_IDS.every((id) => dayless.indexOf('adj:' + id + '/-') !== -1), J(dayless));
}
{
  // Another job of a customer: its own stage decides whether its meeting is on the brief.
  const cust = lead('cust', 'Cust', { stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-20', scheduledStart: undefined, activeJobId: 'jMain' });
  const mtg = { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' };
  const jobs = [
    Object.assign({ id: 'jLost', leadId: 'cust', title: 'Gutters', stage: 'lost', stageRole: 'lost' }, mtg),
    Object.assign({ id: 'jOpen', leadId: 'cust', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job' }, mtg),
  ];
  const keys = MB.collectTodayItems({ appointments: [], leads: [cust], jobs, nowMs: NOW }).map((i) => i.key);
  ok('a lost OTHER job\'s meeting is not on the brief', keys.indexOf('adj:cust/jLost') === -1, J(keys));
  ok('an open other job\'s meeting still is', keys.indexOf('adj:cust/jOpen') !== -1, J(keys));
  const lostCustKeys = MB.collectTodayItems({ appointments: [], leads: [Object.assign({}, cust, { stage: 'lost', stageRole: 'lost' })], jobs, nowMs: NOW }).map((i) => i.key);
  ok('a lost customer card does not hide that customer\'s OPEN other job\'s meeting', lostCustKeys.indexOf('adj:cust/jOpen') !== -1 && lostCustKeys.indexOf('adj:cust/jLost') === -1, J(lostCustKeys));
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
  // FLIPPED 2026-12-20 (Joe: "Yes, drop them too"). This pin used to read "(unchanged) an adjuster meeting is
  // still listed" for a lost lead; a lost lead's meeting is now off this list too, timed or all-day.
  const adj = S.leadDayItems([AD.lostBoth], TODAY, new Set());
  ok('a lost lead\'s adjuster meeting is no longer listed (timed)', !adj.timed.some((t) => t.id === 'adj:lostBoth') && adj.untimed.length === 0, J(adj.timed.map((t) => t.id)));
  const adjAll = S.leadDayItems(Object.values(AD_DAYLESS), TODAY, new Set());
  const adjAllIds = adjAll.untimed.map((u) => u.lead.id);
  for (const id of LOST_IDS) ok(id + ': an all-day meeting is not on the Today list', adjAllIds.indexOf(id) === -1, J(adjAllIds));
  for (const id of KEEP_IDS) ok(id + ': an all-day meeting is still on the Today list', adjAllIds.indexOf(id) !== -1, J(adjAllIds));
  const adjTimed = S.leadDayItems(Object.values(AD), TODAY, new Set()).timed.map((t) => t.id);
  for (const id of LOST_IDS) ok(id + ': a timed meeting is not on the Today list', adjTimed.indexOf('adj:' + id) === -1, J(adjTimed));
  for (const id of KEEP_IDS) ok(id + ': a timed meeting is still on the Today list', adjTimed.indexOf('adj:' + id) !== -1, J(adjTimed));
  // The Ask Joe "what is on the schedule" tool (ask-joe-actions.js getSchedule) answers from this same list.
  // A lost lead with a job day AND a meeting: neither; an open one: both, the timed job and the meeting.
  const bothLost = S.leadDayItems([Object.assign({}, L.lostBoth, { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' })], TODAY, new Set());
  ok('a lost lead with a job day and a meeting: nothing listed', bothLost.timed.length === 0 && bothLost.untimed.length === 0);
  const bothOpen = S.leadDayItems([Object.assign({}, L.open, { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' })], TODAY, new Set());
  ok('an open lead with a job day and a meeting: both listed', bothOpen.timed.map((t) => t.id).sort().join() === 'adj:open,job:open', J(bothOpen.timed.map((t) => t.id)));
  const o = S.leadDayItems([AD.open], TODAY, new Set()).timed[0];
  ok('a non-lost lead\'s meeting row is unchanged (title, status, point in time)', o.id === 'adj:open' && o.title === '🧾 Adjuster meeting · Pat Adjuster · ZZ_QA Open' && o.status === 'adjuster' && o.startTime === o.endTime && o._isAdjuster === true, J(o));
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

  // FLIPPED 2026-12-20 (Joe: "Yes, drop them too"). This pin used to read "(unchanged) a lost lead's booked
  // appointment and adjuster meeting are still listed". The booked appointment (a Cal.com visit the homeowner
  // made) is still listed; the adjuster meeting is now off, as the brief has it.
  const lostBooked = lead('lostBooked', 'LostBooked', { stage: 'lost', stageRole: 'lost', adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' });
  const appt = { id: 'a1', startTime: '2026-12-16T15:00:00Z', endTime: '2026-12-16T16:00:00Z', title: 'Free roof inspection', leadId: 'lostBooked' };
  const ak = keysOf(today({ leads: [lostBooked], appointments: [appt] }));
  ok('a lost lead\'s booked appointment is still listed, its adjuster meeting is not', ak.indexOf('appt:a1') !== -1 && ak.indexOf('adj:lostBooked/-') === -1, J(ak));
  same('…same rows as the brief', { leads: [lostBooked], appointments: [appt] });

  // The adjuster meeting of every lead shape, with no job day: only the lost ones go.
  const adjAll = Object.values(AD);
  const adjKeys = keysOf(today({ leads: adjAll }));
  for (const id of LOST_IDS) ok(id + ': its meeting is not on the Home Today list', adjKeys.indexOf('adj:' + id + '/-') === -1, J(adjKeys));
  for (const id of KEEP_IDS) ok(id + ': its meeting is still on the Home Today list', adjKeys.indexOf('adj:' + id + '/-') !== -1, J(adjKeys));
  same('the Home Today list and the morning brief agree on every meeting (lost and kept)', { leads: adjAll });
  same('…and on all-day meetings', { leads: Object.values(AD_DAYLESS) });
  const openRow = today({ leads: [AD.open] }).find((i) => i.key === 'adj:open/-');
  ok('a non-lost lead\'s meeting row is unchanged', !!openRow && openRow.timeLabel === '10:00 am' && openRow.adjusterName === 'Pat Adjuster' && openRow.carrier === 'Example Mutual' && openRow.claimNumber === 'CL-555', J(openRow));

  // Another job of a customer: its own stage decides whether ITS meeting is listed, not the customer's.
  const mtg = { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' };
  const mjobs = [
    Object.assign({ id: 'jLost', leadId: 'cust', title: 'Gutters', stage: 'lost', stageRole: 'lost' }, mtg),
    Object.assign({ id: 'jOpen', leadId: 'cust', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job' }, mtg),
  ];
  const mk = keysOf(today({ leads: [cust], jobs: mjobs }));
  ok('a lost OTHER job\'s meeting is not on the Home Today list; an open one still is', mk.indexOf('adj:cust/jLost') === -1 && mk.indexOf('adj:cust/jOpen') !== -1, J(mk));
  same('…and the Home Today list matches the brief for other jobs\' meetings', { leads: [cust], jobs: mjobs });
  // The client's copy of the customer carries its own _stageKey / _stageRole; an other job's view must not borrow them.
  const lostCustMem = Object.assign({}, cust, { stage: 'lost', stageRole: 'lost', _stageKey: 'lost', _stageRole: 'lost' });
  const mk2 = keysOf(today({ leads: [lostCustMem], jobs: mjobs }));
  ok('a lost customer card does not hide that customer\'s OPEN other job\'s meeting', mk2.indexOf('adj:cust/jOpen') !== -1 && mk2.indexOf('adj:cust/jLost') === -1, J(mk2));
  const keptCustMem = Object.assign({}, cust, { _stageKey: 'crew_scheduled', _stageRole: 'job' });
  const noStageMtgJob = [Object.assign({ id: 'jBare', leadId: 'cust', title: 'Deck' }, mtg)];
  ok('an other job with no stage of its own: its meeting is not lost', keysOf(today({ leads: [keptCustMem], jobs: noStageMtgJob })).indexOf('adj:cust/jBare') !== -1);
  // A client lead with _stageKey lost (legacy "Closed Lost" name) is off the list.
  const clientLostMtg = lead('clientLost2', 'ClientLost2', { stage: 'Closed Lost', _stageKey: 'lost', _stageRole: 'lost', scheduledDate: undefined, adjusterMeetingDate: TODAY });
  ok('a client lead with _stageKey lost: its all-day meeting is off the list', keysOf(today({ leads: [clientLostMtg] })).indexOf('adj:clientLost2/-') === -1);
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
// The adjuster meeting of a lost lead (Joe, 2026-12-20): off the board too, timed or all-day, with or without a job day.
for (const id of LOST_IDS) ok(id + ': no board event for its adjuster meeting (timed and all-day)', EC.adjusterEvent(AD[id]) === null && EC.adjusterEvent(AD_DAYLESS[id]) === null);
for (const id of KEEP_IDS) ok(id + ': its adjuster meeting is still a board event', !!EC.adjusterEvent(AD[id]) && EC.adjusterEvent(AD[id]).extendedProps.kind === 'adjuster');
for (const d of Object.values(AD).concat(Object.values(AD_DAYLESS))) {
  ok(d.id + ': the board and the feed agree on whether its adjuster meeting exists', (EC.adjusterEvent(d) === null) === (CF.normalizeAdjusterMeeting(d) === null));
}
{
  const ids = (docs) => EC.toEvents({ leads: docs, appointments: [] }).map((e) => e.id);
  const lostBothDoc = Object.assign({}, L.lostBoth, { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' });
  const openBothDoc = Object.assign({}, L.open, { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' });
  ok('the calendar panel (toEvents): a lost lead with a job day and a meeting → nothing', ids([lostBothDoc]).length === 0, J(ids([lostBothDoc])));
  ok('…an open one → the job and the meeting', ids([openBothDoc]).sort().join() === 'adj-open,lead-open', J(ids([openBothDoc])));
  const e = EC.adjusterEvent(AD.open);
  ok('a non-lost lead\'s meeting event is unchanged (title, an hour long, not all-day)', e.title === 'Adjuster meeting · ZZ_QA Open' && e.allDay === false && e.id === 'adj-open' && e.start === '2026-12-16 10:00' && e.end === '2026-12-16 11:00', J(e));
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

  // The same grid for the ADJUSTER MEETING (Joe, 2026-12-20): a lead with only a meeting today and no job day.
  // Every place that serves a meeting follows isLost: the feed, the board, the Today list, the Home Today list,
  // the 6am brief and the Google events (the Google sync is also what the "NBD Jobs" Cal.com block comes from).
  const wrongAdj = [];
  let adjCells = 0, adjLost = 0;
  for (const stage of stages) for (const stageRole of roles) {
    const d = { id: 'g', firstName: 'Grid', address: '1 Test St', adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00', stage, stageRole };
    const lost = SR.isLost(d);
    const feed = CF.normalizeAdjusterMeeting(d) === null;
    const board = EC.adjusterEvent(d) === null;
    const t = ctx.window.NBDSchedule.leadDayItems([d], TODAY, new Set());
    const listed = t.timed.length + t.untimed.length > 0;
    const home = TPF.collectTodayItems({ appointments: [], leads: [d], jobs: [], nowMs: NOW }, { SW }).some((i) => i.source === 'adjuster');
    const brief = MB.collectTodayItems({ appointments: [], leads: [d], jobs: [], nowMs: NOW }).some((i) => i.source === 'adjuster');
    const google = G.desiredEventsForLead(d).length === 0;
    adjCells++; if (lost) adjLost++;
    if (feed !== lost || board !== lost || listed === lost || home === lost || brief === lost || google !== lost) wrongAdj.push(J({ stage, stageRole, lost, feed, board, listed, home, brief, google }));
  }
  ok('every stage × stageRole combination: the adjuster meeting on the feed, board, Today list, Home Today list, brief and Google calendar follows isLost (' + adjCells + ' cases, ' + adjLost + ' lost)', wrongAdj.length === 0 && adjLost > 0, wrongAdj.slice(0, 3).join(' | '));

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

  // The same shapes for the adjuster meeting (Joe, 2026-12-20): a card dragged to Lost drops its meeting at once,
  // a card dragged back out brings it back, in all three client lists.
  const wrongAdjShapes = [];
  for (const [name, extra, expectLost] of shapes) {
    const d = Object.assign({ id: 'g', firstName: 'Grid', adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' }, extra);
    const seen = {
      board: (EC.adjusterEvent(d) === null) === expectLost,
      listed: (() => { const t = ctx.window.NBDSchedule.leadDayItems([d], TODAY, new Set()); return (t.timed.length + t.untimed.length > 0) === !expectLost; })(),
      home: TPF.collectTodayItems({ appointments: [], leads: [d], jobs: [], nowMs: NOW }, { SW }).some((i) => i.source === 'adjuster') === !expectLost,
    };
    const bad = Object.keys(seen).filter((k) => !seen[k]);
    if (bad.length) wrongAdjShapes.push(name + ': ' + bad.join(','));
  }
  ok('in-memory leads: the adjuster meeting on the board, Today list and Home Today list follows the in-memory role too (' + shapes.length + ' shapes)', wrongAdjShapes.length === 0, wrongAdjShapes.join(' | '));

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

  // The same two checks for those jobs' adjuster meetings (Joe, 2026-12-20).
  const mtgJobs = otherJobs.map((j) => Object.assign({}, j, { scheduledDate: undefined, adjusterMeetingDate: TODAY, adjusterMeetingStart: '11:00' }));
  const adjKeyList = (c) => TPF.collectTodayItems({ appointments: [], leads: [c], jobs: mtgJobs, nowMs: NOW }, { SW }).map((i) => i.key);
  const a1 = adjKeyList(custMem);
  ok('other jobs: the customer\'s open _stageRole does not rescue a lost other job\'s meeting (by its own stageRole or its own stage name)', a1.indexOf('adj:custMem/jLostOwn') === -1 && a1.indexOf('adj:custMem/jLostName') === -1 && a1.indexOf('adj:custMem/jOpenOwn') !== -1, J(a1));
  const a2 = adjKeyList(Object.assign({}, custMem, { stage: 'lost', _stageKey: 'lost', _stageRole: 'lost' }));
  ok('other jobs: a customer card just dragged to Lost does not hide that customer\'s open other job\'s meeting', a2.indexOf('adj:custMem/jOpenOwn') !== -1 && a2.indexOf('adj:custMem/jLostOwn') === -1, J(a2));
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

  // The adjuster meeting (Joe, 2026-12-20): a timed meeting is an opaque event, so a cancelled customer's meeting
  // would keep a Cal.com slot blocked. Booked, then lost: the sync deletes it; moved back out: it returns.
  console.log('\nG2. google-calendar.js syncLead — a booked adjuster meeting that is then lost loses its Google event');
  const g2 = fakeGoogle();
  GC._internal.setClient(g2.client);
  const { id: _adjId, ...adjBooked } = AD.open;
  await GC._internal.syncLead('cal', 'L2', adjBooked);
  ok('booked: the meeting is one opaque event on the NBD Jobs calendar (it blocks Cal.com)', g2.live('cal').length === 1 && g2.live('cal')[0].transparency === 'opaque' && /Adjuster meeting/.test(g2.live('cal')[0].summary), J(g2.live('cal').map((e) => e.summary)));
  const adjLost = Object.assign({}, adjBooked, { stage: 'lost', stageRole: 'lost', closedAt: '2026-12-16', lostReason: 'went with another contractor' });
  const r2 = await GC._internal.syncLead('cal', 'L2', adjLost);
  ok('moved to Lost: the sync deletes the meeting event', g2.live('cal').length === 0 && r2.removed === 1 && r2.upserted === 0, J(r2));
  await GC._internal.syncLead('cal', 'L2', Object.assign({}, adjLost, { stage: 'new', stageRole: 'new', lostReason: undefined }));
  ok('moved back out of Lost: the meeting event comes back', g2.live('cal').length === 1);
  // A lead with a job day AND a meeting loses both events in the one sync.
  const g3 = fakeGoogle();
  GC._internal.setClient(g3.client);
  const { id: _bothId, ...bothBooked } = Object.assign({}, L.open, { adjusterMeetingDate: TODAY, adjusterMeetingStart: '10:00' });
  await GC._internal.syncLead('cal', 'L3', bothBooked);
  ok('a job day and a meeting: two events', g3.live('cal').length === 2);
  const r3 = await GC._internal.syncLead('cal', 'L3', Object.assign({}, bothBooked, { stage: 'lost', stageRole: 'lost' }));
  ok('moved to Lost: both are deleted', g3.live('cal').length === 0 && r3.removed === 2, J(r3));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
