/**
 * tests/weekly-logic-2026-12-09.test.js
 * Pins docs/pro/js/weekly-logic.js (Weekly tab math): Monday-Sunday Eastern
 * weeks, booked = inspection scheduled, monthly spend split by day in whole
 * cents (weeks add back to the month), "Not connected" = null never 0, the
 * three alerts silent while blank, and no cross-tenant leakage (the module
 * only sees the leads it is handed; a foreign-company lead is excluded by
 * the caller's company filter, proven with a positive control).
 * Synthetic data only. Run: node tests/weekly-logic-2026-12-09.test.js
 */
'use strict';
const assert = require('assert');
const W = require('../docs/pro/js/weekly-logic.js');
let n = 0;
function t(name, fn) { fn(); n++; }
const TZ = 'America/New_York';
const ms = (iso) => Date.parse(iso);
const KEYS = ['yelp', 'meta_ads', 'referral', 'door_knock'];
const isKey = (k) => KEYS.indexOf(k) >= 0;
const spendKeyOf = (k) => ({ yelp: 'yelp', meta_ads: 'facebook' })[k] || null;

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
    { confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-10T15:00:00Z') },
    { confirmedSource: 'yelp', createdAt: ms('2026-12-08T16:00:00Z') },
    { source: 'Yelp', createdAt: ms('2026-12-09T16:00:00Z') },   // intake hint never used
    { confirmedSource: 'bogus', createdAt: ms('2026-12-09T17:00:00Z') },
    { confirmedSource: 'yelp', createdAt: ms('2026-12-09T17:00:00Z'), deleted: true },
    { confirmedSource: 'yelp', createdAt: ms('2026-12-09T17:00:00Z'), e2eTestData: true },
  ];
  const r = W.weekReport({ leads, tz: TZ, weekStart: '2026-12-08', isSourceKey: isKey });
  const by = Object.fromEntries(r.rows.map((x) => [x.source, x]));
  assert.deepStrictEqual([by.yelp.leads, by.yelp.booked], [2, 1]);
  assert.strictEqual(by.unconfirmed.leads, 2);
});
t('daily spend split sums to the month exactly, remainder on the last day', () => {
  let tot = 0;
  for (let d = 1; d <= 31; d++) tot += W.dayShare(100001, '2026-12-' + String(d).padStart(2, '0'));
  assert.strictEqual(tot, 100001);
  assert.strictEqual(W.dayShare(0, '2026-12-05'), 0);
  assert.strictEqual(W.dayShare(31, '2026-12-31'), 1);
});
t('weeks across a month boundary add back to each month', () => {
  const sm = { '2026-11': { yelp: 30000 }, '2026-12': { yelp: 31000 } };
  let sum = 0;
  // Mondays covering 2026-11-02 .. 2026-12-28 hold all of Nov 2 - Jan 3
  for (let m = '2026-11-02'; m <= '2026-12-28'; m = W.addDays(m, 7)) sum += W.weekSpend(sm, 'yelp', m) || 0;
  const nov1 = W.dayShare(30000, '2026-11-01');                   // Sun Nov 1 falls in the Oct 26 week
  const jan = 0;                                                   // Dec 29-31 is in the Dec 28 week (counted)
  assert.strictEqual(sum + nov1 + jan, 61000);
});
t('no spend entered = null (Not connected), never 0', () => {
  const r = W.weekReport({ leads: [{ confirmedSource: 'referral', createdAt: ms('2026-12-08T15:00:00Z') }], spendMonths: {}, spendKeyOf, sourceKeys: KEYS, tz: TZ, weekStart: '2026-12-08', isSourceKey: isKey });
  assert.strictEqual(r.rows[0].spendCents, null);
  assert.strictEqual(r.total.spendCents, null);
  assert.strictEqual(r.rows[0].costPerBookedCents, null);
});
t('cost per lead / per booked in whole cents; spend-only source still gets a row', () => {
  const spendMonths = { '2026-12': { yelp: 31000, facebook: 62000 } };   // Yelp 1000/day, Meta 2000/day
  const leads = [
    { confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-12T15:00:00Z') },
    { confirmedSource: 'yelp', createdAt: ms('2026-12-08T16:00:00Z') },
    { confirmedSource: 'yelp', createdAt: ms('2026-12-09T16:00:00Z') },
  ];
  const r = W.weekReport({ leads, spendMonths, spendKeyOf, sourceKeys: KEYS, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey });
  const by = Object.fromEntries(r.rows.map((x) => [x.source, x]));
  assert.strictEqual(by.yelp.spendCents, 7000);
  assert.strictEqual(by.yelp.costPerLeadCents, 2333);
  assert.strictEqual(by.yelp.costPerBookedCents, 7000);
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
  const rep = { rows: [{ source: 'yelp', leads: 3, spendCents: 9000, costPerBookedCents: 9000 }, { source: 'meta_ads', leads: 0, spendCents: 14000, costPerBookedCents: null }], total: { leads: 3 } };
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
t('tenant isolation: the module reports only the leads it is handed (positive control + negative)', () => {
  const mine = { companyId: 'A', confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z') };
  const theirs = { companyId: 'B', confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z') };
  const all = [mine, theirs];
  const both = W.weekReport({ leads: all, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey });
  assert.strictEqual(both.total.leads, 2);                        // positive control: the pure module counts what it is given
  const scoped = W.weekReport({ leads: all.filter((l) => l.companyId === 'A'), tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey });
  assert.strictEqual(scoped.total.leads, 1);
  assert.ok(!JSON.stringify(scoped).includes('"B"'));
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
  assert.ok(/leadsourcefixer:\s*\['js\/weekly-logic\.js\?v=\d+',\s*'js\/weekly-data\.js\?v=\d+',\s*'js\/lead-source-fixer\.js/.test(df));
});
t('server copy and digest wiring stay in step with the browser files', () => {
  const fs = require('fs'), pa = require('path');
  const rd = (f) => fs.readFileSync(pa.join(__dirname, f), 'utf8');
  assert.strictEqual(rd('../functions/weekly-logic.js'), rd('../docs/pro/js/weekly-logic.js'));
  assert.deepStrictEqual(require('../functions/owner-weekly-digest-logic.js').SPEND_KEY, require('../docs/pro/js/lead-source-fixer.js').SPEND_KEY);
});
t('Monday digest: last week lead section, spend not entered, alerts only when set, absent when unread', () => {
  const D = require('../functions/owner-weekly-digest-logic.js');
  const base = { invoices: [], estimates: [], deals: [], jobsByLead: {}, todayYmd: '2026-12-14', tz: TZ,
    leads: [
      { id: 'a', confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-12T15:00:00Z') },
      { id: 'b', confirmedSource: 'yelp', createdAt: ms('2026-12-09T15:00:00Z') },
    ] };
  const noSpend = D.render(D.buildDigest(Object.assign({ weekly: { spendMonths: {}, alerts: {} } }, base))).text;
  assert.ok(/Leads 2026-12-07 to 2026-12-13: 2 new, 1 with an inspection booked\. Ad spend not entered/.test(noSpend));
  assert.ok(!/Lead alerts:/.test(noSpend));
  const withSpend = D.render(D.buildDigest(Object.assign({ weekly: { spendMonths: { '2026-12': { yelp: 31000 } }, alerts: { costPerBookedMaxCents: 5000 } } }, base))).text;
  assert.ok(/per booked inspection/.test(withSpend) && /Lead alerts:/.test(withSpend));
  assert.ok(!/Leads 2026-12/.test(D.render(D.buildDigest(Object.assign({ weekly: null }, base))).text));
});
t('booked = a live Cal.com booking; only-cancelled is not booked; no booking doc falls back to inspectionDate', () => {
  const leads = [
    { id: 'L1', confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z') },
    { id: 'L2', confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-11T15:00:00Z') },
    { id: 'L3', confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z') },
    { id: 'L4', confirmedSource: 'yelp', createdAt: ms('2026-12-08T15:00:00Z'), inspectionDate: ms('2026-12-11T15:00:00Z') },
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
console.log('weekly-logic: ' + n + ' passed');
