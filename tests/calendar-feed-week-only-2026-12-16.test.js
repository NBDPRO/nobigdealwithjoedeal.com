/**
 * tests/calendar-feed-week-only-2026-12-16.test.js
 *
 * WHY THIS EXISTS
 * ───────────────
 * Bug sweep SCH-4 (2026-12-16). A job planned to a WEEK but not yet a day
 * (lead.scheduledWeek = that week's Monday, scheduledDate empty — Plan Jobs'
 * "book the week first" flow, 2026-09-29) is drawn as a Mon–Fri all-day bar by
 * buildCalendar → normalizeLeadWeek, and Google Calendar and the in-CRM panel
 * show it. But the getCalendarFeed handler only passed a lead to buildCalendar
 * when it had a scheduledDate in the window or an adjuster meeting, so the
 * subscribed phone calendar silently lacked every week-only job. The same
 * gate sits on the jobs overlay (a customer's OTHER job).
 *
 * This suite runs the REAL handler (stubbed admin SDK, in-memory Firestore),
 * with the clock pinned, so the window edges are exact:
 *
 *   now = Sun 2026-12-20 13:00Z  →  window = Fri 2026-11-20 .. Fri 2027-06-18
 *
 * A week-only bar is in when any of its Mon–Fri days is in the window.
 *
 * Pure Node, no emulator. Run: node tests/calendar-feed-week-only-2026-12-16.test.js
 */
'use strict';

const path = require('path');
const Module = require('module');
const CF = require('../functions/calendar-feed-logic');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

// ── in-memory Firestore (admin-SDK shaped; the queries the feed uses) ───────
function fakeDb(seed) {
  const store = new Map(Object.entries(seed || {}).map(([k, v]) => [k, Object.assign({}, v)]));
  function ref(p) {
    const parts = p.split('/');
    return {
      path: p, id: parts[parts.length - 1],
      get parent() {
        const colPath = parts.slice(0, -1).join('/');
        return { id: parts[parts.length - 2], path: colPath, parent: parts.length > 2 ? ref(parts.slice(0, -2).join('/')) : null };
      },
      get: async () => snap(p),
      update: async (d) => { if (!store.has(p)) throw new Error('NOT_FOUND ' + p); store.set(p, Object.assign({}, store.get(p), d)); },
      set: async (d, o) => { store.set(p, Object.assign({}, (o && o.merge) ? store.get(p) : {}, d)); },
      delete: async () => { store.delete(p); },
    };
  }
  function snap(p) {
    const has = store.has(p);
    return { id: p.split('/').pop(), ref: ref(p), exists: has, data: () => (has ? Object.assign({}, store.get(p)) : undefined) };
  }
  function query(match) {
    const filters = []; let lim = Infinity;
    const q = {
      where(f, op, v) { filters.push([f, op, v]); return q; },
      limit(n) { lim = n; return q; },
      async get() {
        const docs = [];
        for (const p of store.keys()) {
          if (!match(p)) continue;
          const d = store.get(p);
          const pass = filters.every(([f, op, v]) => {
            const x = d[f];
            if (op === '==') return x === v;
            if (op === '>=') return x >= v;
            if (op === '<=') return x <= v;
            throw new Error('fake: op ' + op);
          });
          if (pass) docs.push(snap(p));
          if (docs.length >= lim) break;
        }
        return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
      },
    };
    return q;
  }
  return {
    doc: (p) => ref(p),
    collection: (c) => {
      const depth = c.split('/').length;
      return query((p) => p.startsWith(c + '/') && p.split('/').length === depth + 1);
    },
    collectionGroup: (name) => query((p) => { const s = p.split('/'); return s.length % 2 === 0 && s[s.length - 2] === name; }),
  };
}

// Load functions/calendar-feed.js with the firebase deps stubbed.
function loadFeed(db, users) {
  class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
  const auth = {
    async getUser(uid) {
      if (!users[uid]) { const e = new Error('no user'); e.code = 'auth/user-not-found'; throw e; }
      return Object.assign({ uid }, users[uid]);
    },
  };
  const stubs = {
    'firebase-functions/v2/https': { onCall: (o, h) => ({ __opts: o, __handler: h }), onRequest: (o, h) => ({ __opts: o, __handler: h }), HttpsError },
    'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
    'firebase-admin/firestore': {
      getFirestore: () => db,
      FieldValue: { serverTimestamp: () => '__ts__', increment: (n) => ({ __inc: n }) },
    },
    'firebase-admin/auth': { getAuth: () => auth },
    './integrations/upstash-ratelimit': { enforceRateLimit: async () => ({ allowed: true }), httpRateLimit: async () => true },
    './shared': { callableRateLimit: async () => {}, assertNotViewer: () => {} },
  };
  const real = Module._load;
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return real.apply(this, arguments);
  };
  const abs = path.join(FN, 'calendar-feed.js');
  delete require.cache[abs];
  delete require.cache[path.join(FN, 'member-offboarding.js')];
  try { return require(abs); } finally { Module._load = real; }
}

const NOW = Date.parse('2026-12-20T13:00:00Z');
const TOKEN = 'TOKENABCDEFGHJKLMN';

// Run the handler with the clock pinned; resolves to { code, body }.
async function fetchFeed(leadsAndJobs, nowMs) {
  const now = nowMs == null ? NOW : nowMs;
  const db = fakeDb(Object.assign({
    ['calendar_feed_tokens/' + TOKEN]: { uid: 'rep', companyId: 'co-a', status: 'active' },
  }, leadsAndJobs));
  const mod = loadFeed(db, { rep: { customClaims: { companyId: 'co-a', role: 'sales_rep' } } });
  const res = { code: 0, body: '', headers: {}, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, send(b) { this.body = b; return this; } };
  const realNow = Date.now;
  Date.now = () => now;
  try {
    await mod.getCalendarFeed.__handler({ method: 'GET', path: '/calendar/' + TOKEN + '.ics', headers: {}, get: () => '' }, res);
  } finally { Date.now = realNow; }
  return res;
}
const summaries = (res) => res.body.split('\r\n').filter((l) => l.startsWith('SUMMARY:'));
const has = (res, text) => summaries(res).some((l) => l.indexOf(text) !== -1);

const lead = (extra) => Object.assign({ userId: 'rep', companyId: 'co-a', stage: 'crew_scheduled', stageRole: 'job' }, extra);

(async () => {
  /* ══ A. the handler serves week-only jobs ══════════════════════════ */
  console.log('\nA. getCalendarFeed — a job planned to a week appears on the phone feed');
  {
    const res = await fetchFeed({
      // The day-job control: this is what the feed always carried.
      'leads/DAY': lead({ firstName: 'Dayjob', lastName: 'Control', scheduledDate: '2026-12-22' }),
      // Planned to a week, no day yet — Mon 2026-12-21 .. Fri 2026-12-25.
      'leads/WK': lead({ firstName: 'Weekonly', lastName: 'Plan', scheduledWeek: '2026-12-21' }),
      // The week's Monday written as a mid-week date: mondayOf() snaps it.
      'leads/MID': lead({ firstName: 'Midweek', lastName: 'Typed', scheduledWeek: '2026-12-23' }),
      // Neighbours that must NOT appear.
      'leads/NONE': lead({ firstName: 'Nothing', lastName: 'Planned' }),
      'leads/LOST': lead({ firstName: 'Lost', lastName: 'Weekplan', scheduledWeek: '2026-12-21', stage: 'lost', stageRole: 'lost' }),
      'leads/DEL': lead({ firstName: 'Deleted', lastName: 'Weekplan', scheduledWeek: '2026-12-21', deleted: true }),
      'leads/OTHER': Object.assign(lead({ firstName: 'Someone', lastName: 'Else', scheduledWeek: '2026-12-21' }), { userId: 'another-rep' }),
    });
    ok('status 200', res.code === 200, String(res.code));
    ok('the day-job control is still served', has(res, 'SUMMARY:Dayjob Control'), JSON.stringify(summaries(res)));
    ok('a week-only lead is served as its "Week of:" bar', has(res, 'SUMMARY:Week of: Weekonly Plan'), JSON.stringify(summaries(res)));
    ok('...a week typed as a mid-week date is snapped to its Monday', has(res, 'SUMMARY:Week of: Midweek Typed'));
    ok('...and the bar is Mon–Fri, all-day, free (the plan is not a slot)',
      /DTSTART;VALUE=DATE:20261221\r\nDTEND;VALUE=DATE:20261226\r\n(?:[^\r]*\r\n)*?SUMMARY:Week of: Weekonly Plan/.test(res.body)
      && res.body.indexOf('TRANSP:TRANSPARENT') !== -1);
    ok('a lead with nothing planned is not served', !has(res, 'Nothing Planned'));
    ok('a deleted week plan is not served', !has(res, 'Deleted Weekplan'));
    ok('a LOST lead\'s week plan is not served', !has(res, 'Lost Weekplan'));
    ok('another rep\'s week plan is not served', !has(res, 'Someone Else'));
  }

  /* ══ B. the window edges ═══════════════════════════════════════════ */
  console.log('\nB. the window — a week bar is in when any Mon–Fri day is');
  {
    const wk = (monday, last) => lead({ firstName: 'Week', lastName: last, scheduledWeek: monday });
    const res = await fetchFeed({
      'leads/E1': wk('2026-11-09', 'EndsBefore'),
      'leads/E2': wk('2026-11-16', 'EndsOnOpen'),
      'leads/E3': wk('2027-06-14', 'StartsOnClose'),
      'leads/E4': wk('2027-06-21', 'AfterClose'),
      'leads/E5': wk('2026-01-05', 'LongAgo'),
    });
    ok('a week that ended before the window opens is not served', !has(res, 'Week EndsBefore'), JSON.stringify(summaries(res)));
    ok('a week whose Friday is the first day of the window is served', has(res, 'Week of: Week EndsOnOpen'));
    ok('a week starting inside the last days of the window is served', has(res, 'Week of: Week StartsOnClose'));
    ok('a week after the window is not served', !has(res, 'Week AfterClose'));
    ok('a week long past is not served', !has(res, 'Week LongAgo'));
  }

  // The two edges the Friday-ending window above cannot tell apart.
  console.log('\nB2. the edges to the day');
  {
    const wk = (monday, last) => lead({ firstName: 'Week', lastName: last, scheduledWeek: monday });
    // now = Mon 2026-12-21: the window opens Sat 2026-11-21, the day after the
    // Friday of the week of 11-16 — that week is over, so it stays out.
    const open = await fetchFeed({ 'leads/F1': wk('2026-11-16', 'EndedFriday'), 'leads/F2': wk('2026-11-23', 'NextMonday') }, Date.parse('2026-12-21T13:00:00Z'));
    ok('a week that ended the day before the window opens is not served', !has(open, 'Week EndedFriday'), JSON.stringify(summaries(open)));
    ok('...the next week is', has(open, 'Week of: Week NextMonday'));
    // now = Wed 2026-12-23: the window closes Mon 2027-06-21 — a week that
    // STARTS on the last day is in, the week after is out.
    const close = await fetchFeed({ 'leads/G1': wk('2027-06-21', 'OnLastDay'), 'leads/G2': wk('2027-06-28', 'AfterLastDay') }, Date.parse('2026-12-23T13:00:00Z'));
    ok('a week that starts on the last day of the window is served', has(close, 'Week of: Week OnLastDay'), JSON.stringify(summaries(close)));
    ok('...the week after it is not', !has(close, 'Week AfterLastDay'));

    // scheduledWeek is typed by hand, so the handler must test the week's
    // MONDAY (SW.mondayOf), not the raw string. now = Mon 2026-12-21, window
    // opens Sat 2026-11-21. The raw Friday 2026-11-20 is "before" the window
    // only by a day, but its week (Mon 11-16 .. Fri 11-20) is over, so it is
    // out; tested raw, 11-20 + 5 days = 11-25 would wrongly pull it in.
    const snap = await fetchFeed({
      'leads/H1': wk('2026-11-20', 'FridayTyped'),
      // A Sunday snaps BACK to its week's Monday: Sun 12-27 is the week of Mon 12-21.
      'leads/H2': wk('2026-12-27', 'SundayTyped'),
    }, Date.parse('2026-12-21T13:00:00Z'));
    ok('a past week typed as its Friday is snapped to its Monday and stays out', !has(snap, 'FridayTyped'), JSON.stringify(summaries(snap)));
    ok('a week typed as its Sunday is served as the bar of the Monday before it',
      has(snap, 'SUMMARY:Week of: Week SundayTyped')
      && /DTSTART;VALUE=DATE:20261221\r\nDTEND;VALUE=DATE:20261226\r\n(?:[^\r]*\r\n)*?SUMMARY:Week of: Week SundayTyped/.test(snap.body),
      JSON.stringify(summaries(snap)));
    // The same Sunday at the far edge: now = Wed 2026-12-23, the window closes
    // Mon 2027-06-21. Sun 2027-06-27 is the week of Mon 06-21 (in); tested raw
    // it is past the close and would be dropped.
    const farSun = await fetchFeed({ 'leads/H3': wk('2027-06-27', 'FarSunday') }, Date.parse('2026-12-23T13:00:00Z'));
    ok('a Sunday-typed week whose Monday is the last day of the window is served', has(farSun, 'SUMMARY:Week of: Week FarSunday'), JSON.stringify(summaries(farSun)));
  }

  /* ══ C. a real day wins over a stale week ══════════════════════════ */
  console.log('\nC. a lead with a day is the day job — its old week plan adds nothing');
  {
    const res = await fetchFeed({
      // The day is outside the window; the leftover scheduledWeek is inside it.
      // buildCalendar would never draw the week (a valid day wins), so the
      // handler must not drag the lead in on the week's account.
      'leads/STALE': lead({ firstName: 'Stale', lastName: 'Week', scheduledDate: '2025-01-06', scheduledWeek: '2026-12-21' }),
      'leads/BOTH': lead({ firstName: 'Both', lastName: 'Fields', scheduledDate: '2026-12-22', scheduledWeek: '2026-12-21' }),
    });
    ok('a day outside the window stays out even with a week inside it', !has(res, 'Stale Week'), JSON.stringify(summaries(res)));
    ok('a day inside the window is the day event, not a week bar', has(res, 'SUMMARY:Both Fields') && !has(res, 'Week of: Both Fields'), JSON.stringify(summaries(res)));
  }

  /* ══ D. a customer's other job (the jobs overlay) ══════════════════ */
  console.log('\nD. the jobs overlay — a customer\'s OTHER job planned to a week');
  {
    const res = await fetchFeed({
      'leads/C': lead({ firstName: 'Multi', lastName: 'Job', activeJobId: 'j1' }),
      'leads/C/jobs/j1': { userId: 'rep', title: 'Roof', stage: 'crew_scheduled' },
      'leads/C/jobs/j2': { userId: 'rep', title: 'Fence', stage: 'crew_scheduled', stageRole: 'job', scheduledWeek: '2026-12-21' },
      'leads/C/jobs/j3': { userId: 'rep', title: 'Gutters', stage: 'crew_scheduled', stageRole: 'job', scheduledWeek: '2025-01-06' },
      'leads/C/jobs/j4': { userId: 'rep', title: 'Deck', stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-23' },
    });
    ok('the other job planned to a week in the window is served, titled with the job',
      has(res, 'SUMMARY:Week of: Multi Job — Fence'), JSON.stringify(summaries(res)));
    ok('...one planned to a week long past is not', !has(res, 'Gutters'));
    ok('...a day-planned other job is still served (unchanged)', has(res, 'SUMMARY:Multi Job — Deck'));
    ok('...and the active job with nothing planned adds nothing', !has(res, 'Roof'));
  }

  /* ══ E. a week bar is not an appointment's duplicate ═══════════════ */
  console.log('\nE. dedupLeads — an appointment on the Monday does not eat the "Week of:" bar');
  {
    // A week bar's date is its Monday. dedupLeads drops a lead's all-day event
    // when the same lead has an appointment that New York day (the rep would
    // see the job twice); a week bar is a plan for Mon–Fri, not that day's
    // visit, so the Monday appointment must not take it with it.
    const nowMs = Date.parse('2026-12-20T13:00:00Z');
    const weekLead = { id: 'W1', firstName: 'Week', lastName: 'Only', address: '1 Test St', stage: 'crew_scheduled', stageRole: 'job', scheduledWeek: '2026-12-21' };
    const dayLead = { id: 'D1', firstName: 'Day', lastName: 'Job', address: '2 Test St', stage: 'crew_scheduled', stageRole: 'job', scheduledDate: '2026-12-21' };
    const appt = (leadId, startIso) => ({ id: 'A-' + leadId, leadId, title: 'Inspection', startTime: Date.parse(startIso), endTime: Date.parse(startIso) + 3600000 });
    const subjects = (ics) => ics.split('\r\n').filter((l) => l.startsWith('SUMMARY:'));
    const feed = (leads, appointments) => subjects(CF.buildCalendar({ appointments, leads, nowMs }));
    const mon = '2026-12-21T15:00:00Z';   // 10:00 ET Monday 12-21
    const tue = '2026-12-22T15:00:00Z';

    ok('a week-only lead keeps its bar when it has an appointment on that Monday',
      feed([weekLead], [appt('W1', mon)]).some((l) => l.indexOf('Week of: Week Only') !== -1), JSON.stringify(feed([weekLead], [appt('W1', mon)])));
    ok('...and the appointment is still there too', feed([weekLead], [appt('W1', mon)]).some((l) => l.indexOf('Inspection') !== -1));
    ok('...a Tuesday appointment never touched the bar (unchanged)',
      feed([weekLead], [appt('W1', tue)]).some((l) => l.indexOf('Week of: Week Only') !== -1));
    ok('dedupLeads itself keeps a weekPlan event on its own Monday',
      CF.dedupLeads([CF.normalizeLeadWeek(weekLead)], [CF.normalizeAppointment(appt('W1', mon))]).length === 1);
    // The control the rule was written for: a DAY job and its own timed visit.
    const dayFeed = feed([dayLead], [appt('D1', mon)]);
    ok('a day job with an appointment the same day is still shown once (the appointment)',
      dayFeed.length === 1 && dayFeed[0].indexOf('Inspection') !== -1, JSON.stringify(dayFeed));
    ok('...the same day job with the appointment on another day is shown twice',
      feed([dayLead], [appt('D1', tue)]).length === 2);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
