/**
 * tests/weekly-data-2026-12-10.test.js — the Weekly tab's Firestore reads and
 * writes stay OFF the dashboard's start-up path.
 *
 * PR #3424 first put the weekly alert settings and the appointment read into
 * numbers-data.js, an eager dashboard tag, and the shipped boot bytes went
 * over the ceiling. They now live in docs/pro/js/weekly-data.js, which only
 * the lazy 'leadsourcefixer' bundle (dark-features.js) fetches, before
 * lead-source-fixer.js. This suite runs the real files in a vm:
 *   1. numbers-data.js alone exposes none of the weekly functions
 *   2. the bundle lists weekly-data.js before lead-source-fixer.js, and no
 *      eager dashboard tag loads it
 *   3. weekly-data.js keeps the checks the moved code had: owner only, the
 *      tenant's own doc, cleaned input, a failed read is null not a throw; the
 *      bookings read is bounded by start time and a failed one is null, never [];
 *      a save writes only the fields given (2026-12-10 review); the spend read
 *      for the Weekly tab says a failed read (null), unlike NBDNumbersData.loadSpend
 *      which answers a failed read with "no spend entered" (review round 1)
 *
 * Zero deps. Run: node tests/weekly-data-2026-12-10.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const T = K.suite('WEEKLY DATA — off the start-up path, owner-only, tenant-scoped');
const { ok, section } = T;

const WEEKLY_FNS = ['cleanAlerts', 'loadWeeklyAlerts', 'saveWeeklyAlerts', 'loadAppointments', 'loadMonthlySpend'];

/** A fake Firestore: records every doc/query and serves `docs` by path. */
function fakeWin(o) {
  const calls = { gets: [], sets: [], queries: [] };
  const win = {
    _user: { uid: o.uid || 'u1' },
    _userClaims: o.claims || {},
    db: { fake: true },
    doc: (db, ...p) => ({ path: p.join('/') }),
    getDoc: async (ref) => {
      calls.gets.push(ref.path);
      if (o.failRead) throw new Error('permission-denied');
      const d = (o.docs || {})[ref.path];
      return { exists: () => d !== undefined, data: () => d };
    },
    setDoc: async (ref, data, opt) => { if (o.failWrite) throw new Error('permission-denied'); calls.sets.push({ path: ref.path, data, opt }); },
    serverTimestamp: () => 'SERVER_TS',
    collection: (db, name) => ({ name }),
    where: (f, op, v) => ({ f, op, v }),
    query: (c, ...w) => ({ c: c.name, w }),
    getDocs: async (q) => {
      calls.queries.push(q);
      if (o.failRead) throw new Error('permission-denied');
      return { docs: (o.appts || []).map((a) => ({ id: a.id, data: () => a })) };
    },
  };
  return { win, calls };
}
function load(files, o) {
  const { win, calls } = fakeWin(o || {});
  const ctx = K.loadInVm(files, Object.assign(win, { console: { warn() {}, log() {} } }));
  return { ctx, calls };
}

section('1. numbers-data.js (eager on the dashboard) carries no weekly code');
{
  const { ctx } = load(['docs/pro/js/numbers-data.js']);
  const D = ctx.NBDNumbersData;
  ok('control: numbers-data.js loads and exposes its own reads', !!D && typeof D.loadSpend === 'function' && typeof D.isOwner === 'function');
  const leaked = WEEKLY_FNS.filter((n) => D && n in D);
  ok('none of the weekly functions are on NBDNumbersData', leaked.length === 0, leaked.join(', '));
  ok('and numbers-data.js alone defines no NBDWeeklyData', ctx.NBDWeeklyData === undefined);
}

section('2. the lazy bundle fetches weekly-data.js, before the fixer; no eager tag');
{
  const ctx = K.loadInVm(['docs/pro/js/dark-features.js'], { addEventListener() {} });
  const b = ((ctx.NBDDarkFeatures || {}).bundles || {}).leadsourcefixer || [];
  const files = b.map((u) => u.split('?')[0]);
  const iData = files.indexOf('js/weekly-data.js'), iFixer = files.indexOf('js/lead-source-fixer.js');
  ok('control: the leadsourcefixer bundle lists the fixer', iFixer !== -1, JSON.stringify(b));
  ok('weekly-data.js is in the bundle, before lead-source-fixer.js', iData !== -1 && iData < iFixer, JSON.stringify(b));
  const tags = K.parseTags(K.read('docs/pro/dashboard.html')).$$('script').map((t) => String(t.attrs.src || '').split('?')[0]);
  ok('control: the dashboard has eager script tags (dark-features.js among them)', tags.indexOf('js/dark-features.js') !== -1);
  ok('no dashboard <script> tag loads weekly-data.js', !tags.some((s) => s.endsWith('weekly-data.js')));
}

section('3. weekly-data.js: owner only, the tenant\'s own doc, cleaned input');
(async () => {
  const FILES = ['docs/pro/js/numbers-data.js', 'docs/pro/js/weekly-data.js'];
  const ALERTS = 'companies/co1/owner_numbers/weekly_alerts';
  {
    const { ctx, calls } = load(FILES, { uid: 'u1', claims: { companyId: 'co1', role: 'owner' }, docs: { [ALERTS]: { costPerBookedMaxCents: 15000, volumeDropPct: 30, zeroLeadSpend: true } } });
    const W = ctx.NBDWeeklyData;
    ok('NBDWeeklyData exposes the five functions', !!W && WEEKLY_FNS.every((n) => typeof W[n] === 'function'));
    const a = await W.loadWeeklyAlerts();
    ok('owner: reads the tenant\'s own owner_numbers/weekly_alerts doc', calls.gets.join() === ALERTS && a.costPerBookedMaxCents === 15000 && a.volumeDropPct === 30 && a.zeroLeadSpend === true);
    ok('owner: saves cleaned values (bad numbers off, strings ignored) with who and when', await W.saveWeeklyAlerts({ costPerBookedMaxCents: -5, volumeDropPct: 250, zeroLeadSpend: 'yes' }) === true
      && calls.sets.length === 1 && calls.sets[0].path === ALERTS && calls.sets[0].data.costPerBookedMaxCents === null && calls.sets[0].data.volumeDropPct === null
      && calls.sets[0].data.zeroLeadSpend === false && calls.sets[0].data.updatedBy === 'u1' && calls.sets[0].data.updatedAt === 'SERVER_TS' && calls.sets[0].opt.merge === true);
    const FROM = Date.UTC(2026, 11, 7, 5);
    const ap = await W.loadAppointments(FROM);
    const q = calls.queries[0] || { w: [] };
    ok('owner: appointments are queried by the signed-in uid only', calls.queries.length === 1 && q.c === 'appointments' && q.w[0].f === 'userId' && q.w[0].op === '==' && q.w[0].v === 'u1' && Array.isArray(ap));
    ok('owner: and only those starting at or after the first week shown (bounded read)', q.w.length === 2 && q.w[1].f === 'startTime' && q.w[1].op === '>=' && Object.prototype.toString.call(q.w[1].v) === '[object Date]' && q.w[1].v.getTime() === FROM, JSON.stringify(q.w));
    ok('no start given: no unbounded read', (await W.loadAppointments()) === null && calls.queries.length === 1);
    calls.sets.length = 0;
    ok('a save writes only the fields given (a changed threshold never blanks the others)', await W.saveWeeklyAlerts({ volumeDropPct: 25 }) === true
      && calls.sets.length === 1 && Object.keys(calls.sets[0].data).sort().join() === 'updatedAt,updatedBy,volumeDropPct' && calls.sets[0].data.volumeDropPct === 25, JSON.stringify(calls.sets));
    ok('a save with no known field writes nothing', await W.saveWeeklyAlerts({ bogus: 1 }) === false && calls.sets.length === 1);
  }
  {
    const SPEND = 'companies/co1/owner_numbers/lead_spend';
    const { ctx, calls } = load(FILES, { uid: 'u1', claims: { companyId: 'co1', role: 'owner' }, docs: { [SPEND]: { months: { '2026-12': { nextdoor: 31000 } } } } });
    const m = await ctx.NBDWeeklyData.loadMonthlySpend();
    ok('owner: the spend read is the tenant\'s own lead_spend doc, months as saved', calls.gets.join() === SPEND && m && m['2026-12'].nextdoor === 31000, JSON.stringify([calls.gets, m]));
    const empty = load(FILES, { uid: 'u1', claims: { companyId: 'co1', role: 'owner' } });
    const e = await empty.ctx.NBDWeeklyData.loadMonthlySpend();
    ok('no spend doc yet: an empty object (nothing entered), not null', e && typeof e === 'object' && Object.keys(e).length === 0, JSON.stringify(e));
    const failed = load(FILES, { uid: 'u1', claims: { companyId: 'co1', role: 'owner' }, failRead: true });
    ok('a failed spend read is null (shown as failed), never {} (which reads as "Not connected")', (await failed.ctx.NBDWeeklyData.loadMonthlySpend()) === null);
    const rep2 = load(FILES, { uid: 'u2', claims: { companyId: 'co1', role: 'manager' } });
    ok('not the owner: null and no read', (await rep2.ctx.NBDWeeklyData.loadMonthlySpend()) === null && rep2.calls.gets.length === 0);
  }
  {
    const { ctx, calls } = load(FILES, { uid: 'solo' });
    await ctx.NBDWeeklyData.loadWeeklyAlerts();
    ok('solo owner (no company claim): the doc is keyed by the uid', calls.gets.join() === 'companies/solo/owner_numbers/weekly_alerts');
  }
  for (const role of ['manager', 'sales_rep', 'viewer']) {
    const { ctx, calls } = load(FILES, { uid: 'u2', claims: { companyId: 'co1', role } });
    const W = ctx.NBDWeeklyData;
    const r = [await W.loadWeeklyAlerts(), await W.saveWeeklyAlerts({ volumeDropPct: 30 }), await W.loadAppointments(Date.UTC(2026, 11, 7))];
    ok(role + ': null / false / [] and no read or write at all', r[0] === null && r[1] === false && Array.isArray(r[2]) && r[2].length === 0
      && calls.gets.length === 0 && calls.sets.length === 0 && calls.queries.length === 0);
  }
  {
    const { ctx, calls } = load(['docs/pro/js/weekly-data.js'], { uid: 'u1' });
    ok('without NBDNumbersData nobody counts as the owner (no read)', (await ctx.NBDWeeklyData.loadWeeklyAlerts()) === null && calls.gets.length === 0);
  }
  {
    const { ctx } = load(FILES, { uid: 'u1', failRead: true, failWrite: true });
    const W = ctx.NBDWeeklyData;
    const r = [await W.loadWeeklyAlerts(), await W.saveWeeklyAlerts({ volumeDropPct: 30 }), await W.loadAppointments(Date.UTC(2026, 11, 7))];
    ok('a refused read or write resolves to null / false, never a throw', r[0] === null && r[1] === false);
    ok('a refused bookings read is null (a failed read), never [] (which would show 0 booked)', r[2] === null, JSON.stringify(r[2]));
  }
  T.done();
})().catch((e) => { console.log('  ✗ threw: ' + (e && e.stack)); process.exitCode = 1; });
