/**
 * tests/calendar-lost-leads-readers-2026-12-16.test.js
 *
 * WHY THIS EXISTS
 * ───────────────
 * Second pass on bug sweep SCH-2 (2026-12-16; the first pass is
 * tests/calendar-lost-leads-2026-12-16.test.js). Moving a lead to Lost clears
 * nothing but its stage fields, so a cancelled customer keeps their
 * scheduledDate. The first pass dropped that job from the phone feed, the Google
 * Jobs calendar, the 6am brief, the Home Today list and the Schedule view. Two
 * more server readers build a list of the jobs on a given day or week and still
 * included it:
 *
 *   A. the Monday owner digest's "Jobs on the calendar this week"
 *      (owner-weekly-digest-logic.js jobsThisWeek)
 *   B. the bot door's `schedule` tool (agent-mcp.js), which Marcus / Quinn read
 *      to answer "what is on tomorrow"
 *
 * Lost = functions/stage-roles.js isLost (the persisted stageRole wins, the
 * stage name is the fallback), the one definition every other fix uses. A job
 * that is simply finished (won, closed) is history and stays. A booked
 * appointment and a follow-up are not part of this change. An ADJUSTER MEETING
 * of a lost lead is dropped from the bot door's schedule tool too (Joe,
 * 2026-12-20: "Yes, drop them too"), see section B. (The Monday owner digest
 * never listed adjuster meetings: it is jobs only.)
 *
 * Pure Node: the bot door runs over a tiny in-memory Firestore (firebase-admin
 * stubbed through Module._load). Run: node tests/calendar-lost-leads-readers-2026-12-16.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;

// One in-memory leads collection, read by both owner fields as companyLeads does.
let LEADS = [];
const rowsQuery = (rows) => ({
  where: () => rowsQuery(rows), orderBy: () => rowsQuery(rows), limit: () => rowsQuery(rows),
  get: async () => ({ docs: rows.map((r) => ({ id: r.id, data: () => r })), size: rows.length, empty: !rows.length }),
});
const fakeDb = () => ({
  collection: (n) => rowsQuery(n === 'leads' ? LEADS : []),
  doc: () => ({ get: async () => ({ exists: false, data: () => null }) }),
});
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'firebase-admin/firestore') return { getFirestore: fakeDb, FieldValue: { serverTimestamp: () => ({}) } };
  if (request === 'firebase-admin/auth') return { getAuth: () => ({}) };
  if (/upstash-ratelimit$/.test(request)) return { enforceRateLimit: async () => ({ count: 1 }) };
  return origLoad.apply(this, arguments);
};

const D = require(path.join(FN, 'owner-weekly-digest-logic.js'));
const M = require(path.join(FN, 'agent-mcp.js'));
const SR = require(path.join(FN, 'stage-roles.js'));

const TODAY = '2026-12-16';                  // a Wednesday
const WEEK = { from: '2026-12-14', to: '2026-12-20' };
const DAY = '2026-12-17';
const lead = (id, last, extra) => Object.assign({ id, firstName: 'ZZ_QA', lastName: last, address: '1 Test St', userId: 'co1', companyId: 'co1', scheduledDate: DAY, scheduledStart: '09:00' }, extra);
const L = {
  open: lead('open', 'Open', { stage: 'crew_scheduled', stageRole: 'job' }),
  lostBoth: lead('lostBoth', 'LostBoth', { stage: 'lost', stageRole: 'lost', lostReason: 'went with another contractor' }),
  lostStageOnly: lead('lostStageOnly', 'LostStageOnly', { stage: 'lost' }),
  lostLegacy: lead('lostLegacy', 'LostLegacy', { stage: 'Closed Lost' }),
  lostCustom: lead('lostCustom', 'LostCustom', { stage: 'dead_deal', stageRole: 'lost' }),
  won: lead('won', 'Won', { stage: 'closed', stageRole: 'won', closedAt: '2026-12-10' }),
  reopened: lead('reopened', 'Reopened', { stage: 'new', stageRole: 'new', lostReason: 'came back' }),
};
const LOST_IDS = ['lostBoth', 'lostStageOnly', 'lostLegacy', 'lostCustom'];
const KEEP_IDS = ['open', 'won', 'reopened'];

/* ══ A. the Monday owner digest: jobs on the calendar this week ═════ */
console.log('\nA. owner weekly digest — jobsThisWeek');
{
  const jobs = D.jobsThisWeek(Object.values(L), null, WEEK).map((j) => j.leadId);
  for (const id of LOST_IDS) ok(id + ': not in "jobs on the calendar this week"', jobs.indexOf(id) === -1, J(jobs));
  for (const id of KEEP_IDS) ok(id + ': still listed', jobs.indexOf(id) !== -1, J(jobs));

  // Another job of a customer: its own stage decides, never the customer's.
  const cust = lead('cust', 'Cust', { stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-21', activeJobId: 'jMain' });
  const byLead = { cust: [
    { id: 'jLost', title: 'Gutters', stage: 'lost', stageRole: 'lost', scheduledDate: '2026-12-18' },
    { id: 'jOpen', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-19' },
    { id: 'jBare', title: 'Deck', scheduledDate: '2026-12-20' },
  ] };
  const oj = D.jobsThisWeek([cust], byLead, WEEK).map((j) => j.day);
  ok('a lost OTHER job is off the list; an open one and one with no stage of its own stay', J(oj) === J(['2026-12-19', '2026-12-20']), J(oj));
  const lostCust = Object.assign({}, cust, { stage: 'lost', stageRole: 'lost' });
  const oj2 = D.jobsThisWeek([lostCust], byLead, WEEK).map((j) => j.day);
  ok('a lost customer card does not hide that customer\'s OPEN other jobs', J(oj2) === J(['2026-12-19', '2026-12-20']), J(oj2));

  // The text the owner reads.
  const dig = D.buildDigest({ leads: [L.open, L.lostBoth], jobsByLead: null, invoices: [], estimates: [], deals: [], callItems: null, todayYmd: TODAY });
  const text = D.render(dig).text;
  ok('the filed Monday text names the open job and not the cancelled one', /ZZ_QA Open/.test(text) && !/LostBoth/.test(text), text);
}

/* ══ B. the bot door's schedule tool (agent-mcp.js) ════════════════ */
(async () => {
  console.log('\nB. bot door — the schedule tool');
  const key = { bot: { id: 'marcus', house: true, tools: ['schedule'] }, routeUid: 'co1', companyId: 'co1', tz: 'America/New_York', isNbd: false, profile: {}, settings: {} };
  const schedule = async (leads, date) => {
    LEADS = leads;
    const r = await M._internal.runTool('schedule', { date: date || DAY }, key);
    return JSON.parse(r.content[0].text);
  };
  const all = await schedule(Object.values(L));
  const jobIds = all.items.filter((i) => i.what === 'Job').map((i) => i.lead_id);
  for (const id of LOST_IDS) ok(id + ': not a Job on the schedule', jobIds.indexOf(id) === -1, J(jobIds));
  for (const id of KEEP_IDS) ok(id + ': still a Job on the schedule', jobIds.indexOf(id) !== -1, J(jobIds));

  // FLIPPED 2026-12-20 (Joe: "Yes, drop them too"). This pin used to read "(unchanged) a lost lead's adjuster
  // meeting and follow-up are still listed". The adjuster meeting is now off for a lost lead; the follow-up
  // (a to-do, not a calendar slot) is not part of the decision and still listed.
  const lostExtras = lead('lostX', 'LostX', { stage: 'lost', stageRole: 'lost', scheduledDate: '', adjusterMeetingDate: DAY, adjusterMeetingStart: '10:00', followUp: DAY });
  const x = (await schedule([lostExtras])).items.map((i) => i.what);
  ok('a lost lead\'s adjuster meeting is not listed; its follow-up still is', x.indexOf('Adjuster meeting') === -1 && x.indexOf('Follow-up due') !== -1 && x.indexOf('Job') === -1, J(x));

  // The meeting of every lead shape, with no job day: only the lost ones go. Timed and all-day.
  const meetings = (extra) => Object.values(L).map((d) => Object.assign({}, d, { scheduledDate: '', scheduledStart: undefined, adjusterMeetingDate: DAY }, extra));
  const mIds = async (extra) => (await schedule(meetings(extra))).items.filter((i) => i.what === 'Adjuster meeting').map((i) => i.lead_id);
  for (const [label, extra] of [['a timed', { adjusterMeetingStart: '10:00' }], ['an all-day', { adjusterMeetingStart: undefined }]]) {
    const ids = await mIds(extra);
    for (const id of LOST_IDS) ok(id + ': ' + label + ' adjuster meeting is not on the schedule', ids.indexOf(id) === -1, J(ids));
    for (const id of KEEP_IDS) ok(id + ': ' + label + ' adjuster meeting is still on the schedule', ids.indexOf(id) !== -1, J(ids));
  }
  // A lost lead with a job day AND a meeting: neither. An open one: both. And a non-lost row is byte for byte what it was.
  const jobAndMtg = (id) => Object.assign({}, L[id], { adjusterMeetingDate: DAY, adjusterMeetingStart: '10:00' });
  const lostBoth = (await schedule([jobAndMtg('lostBoth')])).items;
  ok('a lost lead with a job day and a meeting: nothing on the schedule', lostBoth.length === 0, J(lostBoth));
  const openBoth = (await schedule([jobAndMtg('open')])).items;
  ok('an open lead with a job day and a meeting: both, rows unchanged',
    J(openBoth.map((i) => i.what).sort()) === J(['Adjuster meeting', 'Job']) &&
    J(openBoth.find((i) => i.what === 'Adjuster meeting')) === J({ what: 'Adjuster meeting', lead_id: 'open', name: 'ZZ_QA Open', address: '1 Test St', start: '10:00' }), J(openBoth));

  // A multi-day project: no day of a lost one is a Job.
  const proj = (extra) => lead('proj', 'Proj', Object.assign({ scheduledDate: DAY, scheduledEndDate: '2026-12-18', scheduledStart: undefined }, extra));
  const day2 = async (extra) => (await schedule([proj(extra)], '2026-12-18')).items.filter((i) => i.what === 'Job').length;
  ok('a lost multi-day project is no Job on its second day', (await day2({ stage: 'lost', stageRole: 'lost' })) === 0);
  ok('an open multi-day project is a Job on its second day', (await day2({ stage: 'crew_scheduled', stageRole: 'job' })) === 1);

  // One definition of lost: the digest and the door follow stage-roles isLost over a stage × stageRole grid.
  const stages = ['lost', 'Lost', 'LOST', ' lost ', 'Closed Lost', 'closed lost', 'new', 'crew_scheduled', 'closed', 'Closed Won', 'dead_deal', '', undefined];
  const roles = [undefined, '', 'lost', 'won', 'job', 'active', 'new', 'bogus'];
  const wrong = [];
  let cells = 0, lostCells = 0;
  for (const stage of stages) for (const stageRole of roles) {
    const d = lead('g', 'Grid', { stage, stageRole });
    const isLost = SR.isLost(d);
    const digest = D.jobsThisWeek([d], null, WEEK).length === 0;
    const door = (await schedule([d])).items.filter((i) => i.what === 'Job').length === 0;
    cells++; if (isLost) lostCells++;
    if (digest !== isLost || door !== isLost) wrong.push(J({ stage, stageRole, isLost, digest, door }));
  }
  ok('every stage × stageRole combination: the digest and the schedule tool follow isLost (' + cells + ' cases, ' + lostCells + ' lost)', wrong.length === 0, wrong.slice(0, 3).join(' | '));

  // The same grid for the adjuster meeting (Joe, 2026-12-20): a lead with only a meeting that day.
  const wrongAdj = [];
  for (const stage of stages) for (const stageRole of roles) {
    const d = lead('g', 'Grid', { stage, stageRole, scheduledDate: '', adjusterMeetingDate: DAY, adjusterMeetingStart: '10:00' });
    const isLost = SR.isLost(d);
    const door = (await schedule([d])).items.filter((i) => i.what === 'Adjuster meeting').length === 0;
    if (door !== isLost) wrongAdj.push(J({ stage, stageRole, isLost, door }));
  }
  ok('every stage × stageRole combination: the schedule tool\'s adjuster meeting follows isLost (' + cells + ' cases, ' + lostCells + ' lost)', wrongAdj.length === 0 && lostCells > 0, wrongAdj.slice(0, 3).join(' | '));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
