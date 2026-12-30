/**
 * tests/weekly-logic-2026-12-09.test.js
 * Pins docs/pro/js/weekly-logic.js (Weekly tab math): Monday-Sunday Eastern
 * weeks, booked = inspection scheduled, monthly spend split by day in whole
 * cents (weeks add back to the month), "Not connected" = null never 0, the
 * three alerts silent while blank. The logic has no tenant input of its own
 * (no companyId, no reads): what it must not do is carry one company's leads,
 * spend or thresholds into the next call, which the vm test below proves.
 * Review fixes (2026-12-10): zone-exact weeks (DST, any device zone: the suite
 * re-runs itself under TZ=America/Los_Angeles, Asia/Tokyo and UTC), one date
 * formatter per zone, a running week is partial and never alerts, a missing
 * month of spend is flagged, CSV imports are not new leads, promoted prospects
 * and repeat jobs count when they enter the pipeline, odd dates never throw,
 * spend with leads and no bookings alerts, alert text in dollars and labels.
 * Synthetic data only. Run: node tests/weekly-logic-2026-12-09.test.js
 */
'use strict';
const assert = require('assert');
const W = require('../docs/pro/js/weekly-logic.js');
let n = 0, failed = 0;
function t(name, fn) { try { fn(); n++; } catch (e) { failed++; console.error('FAIL ' + name + '\n  ' + (e && e.message)); } }
const TZ = 'America/New_York';
const ms = (iso) => Date.parse(iso);
const KEYS = ['nextdoor', 'meta_ads', 'referral', 'door_knock'];
const isKey = (k) => KEYS.indexOf(k) >= 0;
const spendKeyOf = (k) => ({ nextdoor: 'nextdoor', meta_ads: 'facebook' })[k] || null;

t('weeks run Monday to Sunday', () => {
  assert.strictEqual(W.mondayOf('2026-12-07'), '2026-12-07');
  assert.strictEqual(W.mondayOf('2026-12-13'), '2026-12-07');
  assert.strictEqual(W.mondayOf('2026-12-14'), '2026-12-14');
  assert.strictEqual(W.mondayOf('2027-01-01'), '2026-12-28');
});
t('Eastern boundary: Sunday 11:30pm ET counts in that week, Monday 12:30am ET in the next', () => {
  const leads = [
    { createdAt: ms('2026-12-14T04:30:00Z') },   // Sun 11:30pm ET (Dec = UTC-5)
    { createdAt: ms('2026-12-14T05:30:00Z') },   // Mon 12:30am ET
  ];
  const a = W.weekReport({ leads, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey });
  const b = W.weekReport({ leads, tz: TZ, weekStart: '2026-12-14', isSourceKey: isKey });
  assert.strictEqual(a.total.leads, 1); assert.strictEqual(b.total.leads, 1);
});
t('source is confirmed source only; otherwise unconfirmed; booked = inspectionDate set', () => {
  const leads = [
    { confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-10T15:00:00Z') },
    { confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T16:00:00Z') },
    { source: 'Nextdoor', createdAt: ms('2026-12-09T16:00:00Z') },   // intake hint never used
    { confirmedSource: 'bogus', createdAt: ms('2026-12-09T17:00:00Z') },
    { confirmedSource: 'nextdoor', createdAt: ms('2026-12-09T17:00:00Z'), deleted: true },
    { confirmedSource: 'nextdoor', createdAt: ms('2026-12-09T17:00:00Z'), e2eTestData: true },
  ];
  const r = W.weekReport({ leads, tz: TZ, weekStart: '2026-12-08', isSourceKey: isKey });
  const by = Object.fromEntries(r.rows.map((x) => [x.source, x]));
  assert.deepStrictEqual([by.nextdoor.leads, by.nextdoor.booked], [2, 1]);
  assert.strictEqual(by.unconfirmed.leads, 2);
});
t('sourceOf hook folds a legacy confirmed source before the key check (Yelp dropped 2026-12-12)', () => {
  const keys = ['other', 'referral'];
  const leads = [
    { confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z') },
    { confirmedSource: 'other', createdAt: ms('2026-12-08T16:00:00Z') },
  ];
  const fold = (v) => (v === 'yelp' ? 'other' : v);
  const r = W.weekReport({ leads, tz: TZ, weekStart: '2026-12-08', isSourceKey: (k) => keys.indexOf(k) >= 0, sourceOf: fold });
  const by = Object.fromEntries(r.rows.map((x) => [x.source, x]));
  assert.strictEqual(by.other.leads, 2);
  assert.ok(!by.yelp);
  const bare = W.weekReport({ leads, tz: TZ, weekStart: '2026-12-08', isSourceKey: (k) => keys.indexOf(k) >= 0 });
  assert.strictEqual(Object.fromEntries(bare.rows.map((x) => [x.source, x])).unconfirmed.leads, 1);   // without the hook a stray key is unconfirmed
});
t('daily spend split sums to the month exactly, remainder on the last day', () => {
  let tot = 0;
  for (let d = 1; d <= 31; d++) tot += W.dayShare(100001, '2026-12-' + String(d).padStart(2, '0'));
  assert.strictEqual(tot, 100001);
  assert.strictEqual(W.dayShare(0, '2026-12-05'), 0);
  assert.strictEqual(W.dayShare(31, '2026-12-31'), 1);
});
t('weeks across a month boundary add back to each month', () => {
  const sm = { '2026-11': { nextdoor: 30000 }, '2026-12': { nextdoor: 31000 }, '2027-01': { nextdoor: 31000 } };
  let sum = 0;
  // Mondays covering 2026-11-02 .. 2026-12-28 hold all of Nov 2 - Jan 3
  for (let m = '2026-11-02'; m <= '2026-12-28'; m = W.addDays(m, 7)) sum += W.weekSpend(sm, 'nextdoor', m) || 0;
  const nov1 = W.dayShare(30000, '2026-11-01');                   // Sun Nov 1 falls in the Oct 26 week
  const jan = 3 * W.dayShare(31000, '2027-01-01');                 // Jan 1-3 are in the Dec 28 week too
  assert.strictEqual(sum + nov1 - jan, 61000);
});
t('no spend entered = null (Not connected), never 0', () => {
  const r = W.weekReport({ leads: [{ confirmedSource: 'referral', createdAt: ms('2026-12-08T15:00:00Z') }], spendMonths: {}, spendKeyOf, sourceKeys: KEYS, tz: TZ, weekStart: '2026-12-08', isSourceKey: isKey });
  assert.strictEqual(r.rows[0].spendCents, null);
  assert.strictEqual(r.total.spendCents, null);
  assert.strictEqual(r.rows[0].costPerBookedCents, null);
});
t('cost per lead / per booked in whole cents; spend-only source still gets a row', () => {
  const spendMonths = { '2026-12': { nextdoor: 31000, facebook: 62000 } };   // Nextdoor 1000/day, Meta 2000/day
  const leads = [
    { confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-12T15:00:00Z') },
    { confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T16:00:00Z') },
    { confirmedSource: 'nextdoor', createdAt: ms('2026-12-09T16:00:00Z') },
  ];
  const r = W.weekReport({ leads, spendMonths, spendKeyOf, sourceKeys: KEYS, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey, nowMs: ms('2027-01-20T12:00:00Z') });
  const by = Object.fromEntries(r.rows.map((x) => [x.source, x]));
  assert.strictEqual(by.nextdoor.spendCents, 7000);
  assert.strictEqual(by.nextdoor.costPerLeadCents, 2333);
  assert.strictEqual(by.nextdoor.costPerBookedCents, 7000);
  assert.strictEqual(by.meta_ads.leads, 0);
  assert.strictEqual(by.meta_ads.spendCents, 14000);
  assert.strictEqual(r.total.spendCents, 21000);
});
t('alerts are silent while every threshold is blank', () => {
  const rep = { rows: [{ source: 'meta_ads', leads: 0, spendCents: 14000, costPerBookedCents: 99999999 }], total: { leads: 0 } };
  [{}, { costPerBookedMaxCents: '', zeroLeadSpend: false, volumeDropPct: null }, { costPerBookedMaxCents: 0, volumeDropPct: 0 }, undefined]
    .forEach((th) => assert.deepStrictEqual(W.alerts({ report: rep, priorCounts: [10, 10, 10, 10], thresholds: th }), []));
});
t('each alert fires only when its own threshold is set', () => {
  const rep = { rows: [{ source: 'nextdoor', leads: 3, spendCents: 9000, costPerBookedCents: 9000 }, { source: 'meta_ads', leads: 0, spendCents: 14000, costPerBookedCents: null }], total: { leads: 3 } };
  const prior = [10, 10, 10, 10];
  const a = W.alerts({ report: rep, priorCounts: prior, thresholds: { costPerBookedMaxCents: 5000 } });
  assert.deepStrictEqual(a.map((x) => x.type), ['costPerBooked']);
  const b = W.alerts({ report: rep, priorCounts: prior, thresholds: { zeroLeadSpend: true } });
  assert.deepStrictEqual(b.map((x) => [x.type, x.source]), [['zeroLeadSpend', 'meta_ads']]);
  const c = W.alerts({ report: rep, priorCounts: prior, thresholds: { volumeDropPct: 30 } });
  assert.deepStrictEqual(c.map((x) => x.type), ['volumeDrop']);
});
t('volume drop boundary: exactly 30% down fires, 29% does not; empty prior history is silent', () => {
  const f = (leads, prior) => W.alerts({ report: { rows: [], total: { leads } }, priorCounts: prior, thresholds: { volumeDropPct: 30 } }).length;
  assert.strictEqual(f(7, [10, 10, 10, 10]), 1);
  assert.strictEqual(f(8, [10, 10, 10, 10]), 0);
  assert.strictEqual(f(0, [0, 0, 0, 0]), 0);
  assert.strictEqual(f(0, []), 0);
});
t('prior four weeks counted oldest first', () => {
  const leads = [];
  const add = (iso, k) => { for (let i = 0; i < k; i++) leads.push({ createdAt: ms(iso) }); };
  add('2026-11-10T15:00:00Z', 1); add('2026-11-17T15:00:00Z', 2); add('2026-11-24T15:00:00Z', 3); add('2026-12-01T15:00:00Z', 4); add('2026-12-08T15:00:00Z', 9);
  assert.deepStrictEqual(W.priorLeadCounts({ leads, tz: TZ }, '2026-12-07'), [1, 2, 3, 4]);
});
t('source guards: pure, no DOM / network / inline handlers', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../docs/pro/js/weekly-logic.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/document\.|fetch\(|XMLHttpRequest|firebase|localStorage|innerHTML/.test(src));
});
t('Weekly tab is wired: tab button, spend box, owner-gated, weekly-logic loads before the fixer', () => {
  const fs = require('fs'), pa = require('path');
  const fx = fs.readFileSync(pa.join(__dirname, '../docs/pro/js/lead-source-fixer.js'), 'utf8');
  assert.ok(/data-lsf-tab="weekly"/.test(fx) && /data-lsf-act="spend-save"/.test(fx) && /Not connected/.test(fx));
  const df = fs.readFileSync(pa.join(__dirname, '../docs/pro/js/dark-features.js'), 'utf8');
  assert.ok(/leadsourcefixer:\s*\['js\/weekly-logic\.js\?v=\d+',\s*'js\/weekly-data\.js\?v=\d+',\s*'js\/lead-cost-average\.js\?v=\d+',\s*'js\/yelp-months\.js\?v=\d+',\s*'js\/lead-source-fixer\.js/.test(df));
});
t('server copy and digest wiring stay in step with the browser files', () => {
  const fs = require('fs'), pa = require('path');
  const rd = (f) => fs.readFileSync(pa.join(__dirname, f), 'utf8');
  assert.strictEqual(rd('../functions/weekly-logic.js'), rd('../docs/pro/js/weekly-logic.js'));
  assert.deepStrictEqual(require('../functions/owner-weekly-digest-logic.js').SOURCES, require('../docs/pro/js/lead-source-fixer.js').SOURCES);
});
// 2026-12-10 review: every company_admin can read agent_inbox, so the digest carries new leads and booked only;
// spend, cost per lead and alerts stay in the owner-only Weekly tab (tests/owner-weekly-digest-weekly-2026-12-10.test.js).
t('Monday digest: last week new leads and booked, never spend or alerts, absent when unread', () => {
  const D = require('../functions/owner-weekly-digest-logic.js');
  const base = { invoices: [], estimates: [], deals: [], jobsByLead: {}, todayYmd: '2026-12-14', tz: TZ,
    leads: [
      { id: 'a', confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-12T15:00:00Z') },
      { id: 'b', confirmedSource: 'nextdoor', createdAt: ms('2026-12-09T15:00:00Z') },
    ] };
  const noSpend = D.render(D.buildDigest(Object.assign({ weekly: { appointments: [] } }, base))).text;
  assert.ok(/New leads 2026-12-07 to 2026-12-13: 2, 1 with an inspection booked\./.test(noSpend));
  assert.ok(/- Nextdoor: 2 leads, 1 booked/.test(noSpend));
  const withSpend = D.render(D.buildDigest(Object.assign({ weekly: { appointments: [], spendMonths: { '2026-12': { nextdoor: 31000 } }, alerts: { costPerBookedMaxCents: 5000 } } }, base))).text;
  assert.ok(!/per booked|\$[1-9]|Lead alerts:/.test(withSpend));
  assert.ok(!/New leads 2026-12/.test(D.render(D.buildDigest(Object.assign({ weekly: null }, base))).text));
});
t('booked = a live Cal.com booking; only-cancelled is not booked; no booking doc falls back to inspectionDate', () => {
  const leads = [
    { id: 'L1', confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T15:00:00Z') },
    { id: 'L2', confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-11T15:00:00Z') },
    { id: 'L3', confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T15:00:00Z') },
    { id: 'L4', confirmedSource: 'nextdoor', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-11T15:00:00Z') },
  ];
  const appointments = [
    { leadId: 'L1', status: 'booked' },
    { leadId: 'L2', status: 'cancelled' },                // cancelled: not booked even though a date is set
    { leadId: 'L3', status: 'cancelled' }, { leadId: 'L3', status: 'rescheduled' },   // rebooked: counts once
  ];
  const r = W.weekReport({ leads, appointments, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey });
  assert.strictEqual(r.rows[0].leads, 4);
  assert.strictEqual(r.rows[0].booked, 3);                // L1, L3 live; L4 falls back to inspectionDate; L2 cancelled
});

// ── Review fixes, 2026-12-10 ─────────────────────────────────────────────
const fs = require('fs'), path = require('path'), vm = require('vm');
const LOGIC = path.join(__dirname, '../docs/pro/js/weekly-logic.js');
const H = 3600000;
/** A fresh copy of the shipped file in its own vm, with an optional Intl stand-in. */
function freshLogic(intl) {
  const ctx = vm.createContext(intl ? { Intl: intl } : {});
  vm.runInContext(fs.readFileSync(LOGIC, 'utf8'), ctx, { filename: 'weekly-logic.js' });
  return ctx.NBDWeeklyLogic;
}
const rowOf = (r, k) => r.rows.find((x) => x.source === k);

t('a. week = Monday 00:00:00.000 to Sunday 23:59:59.999 in the given zone, 167 and 169 hours across DST', () => {
  const b = (ymd, tz) => W.weekBounds(ymd, tz);
  const n = b('2026-12-09', TZ);
  assert.deepStrictEqual([n.from, n.to, n.startMs, n.endMs], ['2026-12-07', '2026-12-13', ms('2026-12-07T05:00:00Z'), ms('2026-12-14T04:59:59.999Z')]);
  const spring = b('2026-03-04', TZ), fall = b('2026-10-28', TZ);
  assert.strictEqual(spring.endMs + 1 - spring.startMs, 167 * H);
  assert.strictEqual(fall.endMs + 1 - fall.startMs, 169 * H);
  assert.strictEqual(n.endMs + 1 - n.startMs, 168 * H);
  assert.deepStrictEqual([spring.startMs, spring.endMs], [ms('2026-03-02T05:00:00Z'), ms('2026-03-09T03:59:59.999Z')]);
  assert.deepStrictEqual([fall.startMs, fall.endMs], [ms('2026-10-26T04:00:00Z'), ms('2026-11-02T04:59:59.999Z')]);
  const la = b('2026-12-09', 'America/Los_Angeles');
  assert.strictEqual(la.startMs, ms('2026-12-07T08:00:00Z'));
  // no zone, or a zone that does not exist, is the company default (Eastern), never the device's
  assert.strictEqual(b('2026-12-09').startMs, n.startMs);
  assert.strictEqual(b('2026-12-09', 'Not/AZone').startMs, n.startMs);
});
t('a. the last and first millisecond of a week land on the right side, DST weeks too, from any device zone', () => {
  const cases = [
    ['2026-03-02', '2026-03-09T03:59:59.999Z', '2026-03-09T04:00:00.000Z', '2026-03-02T04:59:59.999Z'],
    ['2026-10-26', '2026-11-02T04:59:59.999Z', '2026-11-02T05:00:00.000Z', '2026-10-26T03:59:59.999Z'],
    ['2026-12-07', '2026-12-14T04:59:59.999Z', '2026-12-14T05:00:00.000Z', '2026-12-07T04:59:59.999Z'],
  ];
  cases.forEach(([mon, last, next, before]) => {
    const leads = [{ id: 'a', createdAt: ms(last) }, { id: 'b', createdAt: ms(next) }, { id: 'c', createdAt: ms(before) }];
    const r = W.weekReport({ leads, tz: TZ, weekStart: mon, nowMs: ms('2027-01-20T12:00:00Z') });
    assert.strictEqual(r.total.leads, 1, mon);
  });
  // with no weekStart the week is the one holding nowMs in the company zone: Sun 11:30pm ET is still last week
  const r = W.weekReport({ leads: [], tz: TZ, nowMs: ms('2026-12-14T04:30:00Z') });
  assert.strictEqual(r.week.from, '2026-12-07');
  assert.strictEqual(W.dayOf(ms('2026-12-14T04:30:00Z'), TZ), '2026-12-13');
});
t('b. one date formatter per zone, not one per lead (3,000 leads, every pass)', () => {
  let built = 0;
  const Real = Intl.DateTimeFormat;
  function Spy(a, o) { built++; return new Real(a, o); }
  const L = freshLogic({ DateTimeFormat: Spy });
  const leads = [];
  for (let i = 0; i < 3000; i++) {
    const at = ms('2026-11-02T15:00:00Z') + i * 20 * 60000;
    leads.push({ id: 'L' + i, confirmedSource: i % 2 ? 'nextdoor' : 'referral', createdAt: i % 3 === 0 ? { seconds: at / 1000 } : i % 3 === 1 ? at : new Date(at).toISOString().slice(0, 19) });
  }
  const o = { leads, tz: TZ, weekStart: '2026-11-30', nowMs: ms('2026-12-20T12:00:00Z'), isSourceKey: isKey, spendMonths: { '2026-11': { nextdoor: 30000 }, '2026-12': { nextdoor: 31000 } }, spendKeyOf, sourceKeys: KEYS };
  const rep = L.weekReport(o);
  L.alerts({ report: rep, priorCounts: L.priorLeadCounts(o, rep.week.from), thresholds: { costPerBookedMaxCents: 100, volumeDropPct: 10, zeroLeadSpend: true } });
  assert.ok(rep.total.leads > 0);
  assert.ok(built <= 2, 'formatters built: ' + built);
});
t('c. the running week is partial: spend for the days so far only, and no alerts from it', () => {
  const spendMonths = { '2026-11': { nextdoor: 30000, facebook: 60000 }, '2026-12': { nextdoor: 31000, facebook: 62000 } };
  const leads = [];
  for (let w = 1; w <= 4; w++) for (let i = 0; i < 10; i++) leads.push({ confirmedSource: 'nextdoor', createdAt: ms('2026-12-07T15:00:00Z') - w * 7 * 86400000 });
  leads.push({ confirmedSource: 'nextdoor', createdAt: ms('2026-12-07T13:00:00Z') });
  const th = { costPerBookedMaxCents: 100, volumeDropPct: 10, zeroLeadSpend: true };
  const monday9am = ms('2026-12-07T14:00:00Z');
  const o = { leads, spendMonths, spendKeyOf, sourceKeys: KEYS, isSourceKey: isKey, tz: TZ, nowMs: monday9am };
  const cur = W.weekReport(o);
  assert.strictEqual(cur.week.from, '2026-12-07');
  assert.strictEqual(cur.partial, true);
  assert.strictEqual(cur.daysCounted, 1);
  assert.strictEqual(rowOf(cur, 'nextdoor').spendCents, 1000);           // Monday only, not 7 days
  assert.strictEqual(rowOf(cur, 'meta_ads').spendCents, 2000);
  assert.deepStrictEqual(W.alerts({ report: cur, priorCounts: W.priorLeadCounts(o, cur.week.from), thresholds: th }), []);
  // the week that just ended is complete and does alert
  const last = W.weekReport(Object.assign({}, o, { weekStart: '2026-11-30' }));
  assert.strictEqual(last.partial, false);
  assert.strictEqual(last.daysCounted, 7);
  assert.strictEqual(rowOf(last, 'meta_ads').spendCents, 14000);
  assert.ok(W.alerts({ report: last, priorCounts: W.priorLeadCounts(o, last.week.from), thresholds: th }).length > 0);
  // the Monday digest reports the week that just ended, complete
  const D = require('../functions/owner-weekly-digest-logic.js');
  const d = D.buildDigest({ invoices: [], estimates: [], deals: [], jobsByLead: {}, todayYmd: '2026-12-07', tz: TZ, leads, weekly: { spendMonths, alerts: th } });
  assert.strictEqual(d.weekly.report.week.from, '2026-11-30');
  assert.strictEqual(d.weekly.report.partial, false);
  assert.strictEqual(d.weekly.alerts, undefined);       // alerts stay in the owner-only Weekly tab
});
t('d. a week across two months with one month of spend missing says which month, and shows no total for it', () => {
  const base = { leads: [{ confirmedSource: 'nextdoor', createdAt: ms('2026-12-01T15:00:00Z') }], spendKeyOf, sourceKeys: KEYS, isSourceKey: isKey, tz: TZ, weekStart: '2026-11-30', nowMs: ms('2027-01-20T12:00:00Z') };
  const half = W.weekReport(Object.assign({ spendMonths: { '2026-11': { nextdoor: 30000 } } }, base));
  const y = rowOf(half, 'nextdoor');
  assert.strictEqual(y.spendCents, null);
  assert.deepStrictEqual(y.spendMissingMonths, ['2026-12']);
  assert.strictEqual(y.spendPartialCents, 1000);                      // Nov 30 only
  assert.strictEqual(y.costPerLeadCents, null);
  assert.strictEqual(half.total.spendCents, null);
  assert.deepStrictEqual(half.total.spendMissingMonths, ['2026-12']);
  assert.strictEqual(W.weekSpend({ '2026-11': { nextdoor: 30000 } }, 'nextdoor', '2026-11-30'), null);
  const full = W.weekReport(Object.assign({ spendMonths: { '2026-11': { nextdoor: 30000 }, '2026-12': { nextdoor: 31000 } } }, base));
  assert.strictEqual(rowOf(full, 'nextdoor').spendCents, 7000);
  assert.deepStrictEqual(rowOf(full, 'nextdoor').spendMissingMonths, []);
  assert.deepStrictEqual(full.total.spendMissingMonths, []);
});
t('e. customers brought in by the CSV importer are not new leads of the import week', () => {
  const imported = [];
  for (let i = 0; i < 40; i++) imported.push({ confirmedSource: 'nextdoor', createdAt: ms('2026-11-10T15:00:00Z'), importedAt: ms('2026-11-10T15:00:00Z'), meter: 'import' });
  imported.push({ confirmedSource: 'nextdoor', createdAt: ms('2026-11-10T15:00:00Z'), meter: 'import' });
  const normal = [];
  ['2026-11-11', '2026-11-18', '2026-11-25', '2026-12-02', '2026-12-09'].forEach((d) => { for (let i = 0; i < 5; i++) normal.push({ confirmedSource: 'nextdoor', createdAt: ms(d + 'T15:00:00Z') }); });
  const o = { leads: imported.concat(normal), tz: TZ, isSourceKey: isKey, nowMs: ms('2026-12-20T12:00:00Z') };
  const wk = W.weekReport(Object.assign({ weekStart: '2026-11-09' }, o));
  assert.strictEqual(wk.total.leads, 5);
  assert.strictEqual(wk.imported, 41);
  assert.deepStrictEqual(W.priorLeadCounts(o, '2026-12-07'), [5, 5, 5, 5]);
  const rep = W.weekReport(Object.assign({ weekStart: '2026-12-07' }, o));
  assert.deepStrictEqual(W.alerts({ report: rep, priorCounts: W.priorLeadCounts(o, '2026-12-07'), thresholds: { volumeDropPct: 30 } }), []);
});
t('f. a promoted prospect counts the week it was promoted; a repeat customer\'s new job counts the week it was added', () => {
  const leads = [
    { id: 'P', confirmedSource: 'door_knock', createdAt: ms('2026-10-05T15:00:00Z'), promotedAt: { seconds: ms('2026-12-08T15:00:00Z') / 1000 } },
    { id: 'R', confirmedSource: 'referral', createdAt: ms('2025-06-01T15:00:00Z'), inspectionDate: ms('2025-06-03T15:00:00Z') },
  ];
  const jobsByLead = { R: [{ id: 'j1', origin: 'add_job', createdAt: ms('2026-12-09T15:00:00Z') }, { id: 'j0', createdAt: ms('2026-12-09T15:00:00Z') }, { id: 'j2', origin: 'add_job', deleted: true, createdAt: ms('2026-12-10T15:00:00Z') }] };
  const o = { leads, jobsByLead, tz: TZ, isSourceKey: isKey, nowMs: ms('2027-01-20T12:00:00Z') };
  const dec = W.weekReport(Object.assign({ weekStart: '2026-12-07' }, o));
  assert.strictEqual(rowOf(dec, 'door_knock').leads, 1);
  assert.strictEqual(rowOf(dec, 'referral').leads, 1);                 // the add_job job only, once
  assert.strictEqual(rowOf(dec, 'referral').repeat, 1);
  assert.strictEqual(rowOf(dec, 'referral').booked, 0);                // the 2025 inspection is not this job's
  assert.strictEqual(W.weekReport(Object.assign({ weekStart: '2026-10-05' }, o)).total.leads, 0);
});
t('g. every real createdAt form lands in its week; odd ones never throw and are counted as undated', () => {
  const at = ms('2026-12-08T15:00:00Z');
  const good = [
    { toMillis: () => at }, { toDate: () => new Date(at) }, { seconds: at / 1000, nanoseconds: 5e8 }, { _seconds: at / 1000, _nanoseconds: 0 },
    new Date(at), '2026-12-08T15:00:00Z', '2026-12-08T10:00:00-05:00', '2026-12-13T23:30:00', '2026-12-13', at, String(at), at / 1000,
  ];
  const bad = [undefined, null, '', 'soon', {}, NaN, new Date('x'), { toMillis: () => { throw new Error('boom'); } }, { seconds: 'x' }, -5, 0, [], true];
  const leads = good.map((c, i) => ({ id: 'g' + i, createdAt: c })).concat(bad.map((c, i) => ({ id: 'b' + i, createdAt: c })));
  const r = W.weekReport({ leads, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey, nowMs: ms('2027-01-20T12:00:00Z') });
  assert.strictEqual(r.total.leads, good.length);
  assert.strictEqual(r.undated, bad.length);
  // a wall-clock string with no offset is company time: Sunday 11:30pm ET is this week, Monday 12:30am is not
  assert.strictEqual(W.weekReport({ leads: [{ createdAt: '2026-12-14T00:30:00' }], tz: TZ, weekStart: '2026-12-07', nowMs: ms('2027-01-20T12:00:00Z') }).total.leads, 0);
  assert.deepStrictEqual(W.priorLeadCounts({ leads, tz: TZ }, '2026-12-14'), [0, 0, 0, good.length]);
});
t('h. spend with leads and zero bookings fires the cost-per-booked alert', () => {
  const rep = { rows: [{ source: 'nextdoor', leads: 3, booked: 0, spendCents: 9000, costPerBookedCents: null }], total: { leads: 3 } };
  const a = W.alerts({ report: rep, priorCounts: [], thresholds: { costPerBookedMaxCents: 50000 } });
  assert.deepStrictEqual(a.map((x) => [x.type, x.source]), [['costPerBooked', 'nextdoor']]);
  assert.deepStrictEqual(W.alerts({ report: rep, priorCounts: [], thresholds: {} }), []);
});
t('i. alert text is in dollars with the source\'s own name, and carries the numbers the screen needs', () => {
  const rep = { rows: [
    { source: 'meta_ads', leads: 3, booked: 1, spendCents: 7050, costPerBookedCents: 7050 },
    { source: 'google_lsa', leads: 0, booked: 0, spendCents: 140000, costPerBookedCents: null },
    { source: 'nextdoor', leads: 2, booked: 0, spendCents: 9000, costPerBookedCents: null },
  ], total: { leads: 5 } };
  const labelOf = (k) => ({ meta_ads: 'Facebook / Instagram', google_lsa: 'Google Local Services' })[k];
  const a = W.alerts({ report: rep, priorCounts: [10, 10, 10, 10], labelOf, thresholds: { costPerBookedMaxCents: 5000, zeroLeadSpend: true, volumeDropPct: 30 } });
  const m = a.map((x) => x.message);
  assert.ok(m.every((s) => !/_|cents/i.test(s)), m.join(' | '));
  assert.ok(/^Facebook \/ Instagram: \$70\.50 per booked inspection/.test(m[0]) && /\$50/.test(m[0]), m[0]);
  assert.deepStrictEqual([a[0].label, a[0].valueCents, a[0].limitCents], ['Facebook / Instagram', 7050, 5000]);
  assert.ok(/^Nextdoor: \$90 spent/.test(m[1]) && /no inspections booked/.test(m[1]), m[1]);
  assert.ok(/^Google Local Services: \$1,400 spent/.test(m[2]) && /no leads/.test(m[2]), m[2]);
  assert.ok(/down 50%/.test(m[3]), m[3]);
  assert.strictEqual(W.fmtDollars(123456), '$1,234.56');
  assert.strictEqual(W.fmtDollars(-500), '-$5');
});
t('j. nothing carries over between calls: company B\'s result is the same whether or not company A ran first', () => {
  const run = (L, co) => {
    const o = { leads: co.leads, appointments: co.appts, spendMonths: co.spend, spendKeyOf, sourceKeys: KEYS, isSourceKey: isKey, tz: co.tz, weekStart: '2026-11-30', nowMs: ms('2027-01-20T12:00:00Z') };
    const report = L.weekReport(o);
    return JSON.parse(JSON.stringify({ report, prior: L.priorLeadCounts(o, report.week.from), alerts: L.alerts({ report, priorCounts: L.priorLeadCounts(o, report.week.from), thresholds: co.th }) }));
  };
  const A = { tz: 'America/Los_Angeles', th: { costPerBookedMaxCents: 1, zeroLeadSpend: true, volumeDropPct: 1 }, spend: { '2026-11': { nextdoor: 99000, facebook: 99000 }, '2026-12': { nextdoor: 99000, facebook: 99000 } },
    appts: [{ leadId: 'a1', status: 'booked' }], leads: [{ id: 'a1', confirmedSource: 'nextdoor', createdAt: ms('2026-12-01T15:00:00Z') }, { id: 'a2', confirmedSource: 'meta_ads', createdAt: ms('2026-11-24T15:00:00Z') }] };
  const B = { tz: TZ, th: {}, spend: {}, appts: [], leads: [{ id: 'b1', confirmedSource: 'referral', createdAt: ms('2026-12-02T15:00:00Z') }] };
  const alone = run(freshLogic(), B);
  const L = freshLogic();
  const a = run(L, A);
  assert.ok(a.alerts.length > 0 && a.report.total.spendCents > 0);   // positive control: A has spend, alerts, a booking
  assert.deepStrictEqual(run(L, B), alone);
  assert.deepStrictEqual(alone.alerts, []);
  assert.strictEqual(alone.report.total.spendCents, null);
});

// Re-run the whole suite under other device zones: nothing may depend on the process zone.
const ZONES = { 'America/Los_Angeles': 480, 'Asia/Tokyo': -540, UTC: 0 };
if (process.env.WEEKLY_LOGIC_TZ_CHILD) {
  const want = ZONES[process.env.TZ];
  assert.strictEqual(new Date(ms('2026-12-08T15:00:00Z')).getTimezoneOffset(), want, 'TZ=' + process.env.TZ + ' did not take effect');
} else {
  Object.keys(ZONES).forEach((z) => {
    const r = require('child_process').spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { TZ: z, WEEKLY_LOGIC_TZ_CHILD: '1' }), encoding: 'utf8' });
    assert.strictEqual(r.status, 0, 'TZ=' + z + ':\n' + r.stdout + r.stderr);
    n++;
  });
}
if (failed) { console.error('weekly-logic: ' + failed + ' failed'); process.exit(1); }
console.log('weekly-logic: ' + n + ' passed' + (process.env.WEEKLY_LOGIC_TZ_CHILD ? ' (TZ=' + process.env.TZ + ')' : ''));
