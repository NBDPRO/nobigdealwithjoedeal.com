/**
 * tests/weekly-tab-2026-12-10.test.js — the Weekly tab of "Where customers
 * came from" (docs/pro/js/lead-source-fixer.js), driven through the REAL file
 * and the REAL docs/pro/js/weekly-logic.js in a vm, with a fake DOM.
 *
 * Pins, by behaviour:
 *   1. the week is the COMPANY's week (companyProfile.timezone / timeZone,
 *      default America/New_York), never the device's: the suite re-runs itself
 *      with TZ=America/Los_Angeles and TZ=Asia/Tokyo around a Sunday/Monday
 *      midnight in Eastern time and checks the week shown and the leads counted;
 *   2. the running week says it is not over; alerts come from the last full
 *      week, in dollars, with the screen's source names;
 *   3. a week that runs into a month with no spend says which month is missing,
 *      and its box saves THAT month (read off the box as drawn), the toast
 *      naming it;
 *   4. the tab, its reads and its data are for the owner only;
 *   5. a failed read of the alert settings or the bookings looks like a failed
 *      read (never blank, never 0), saving is blocked until a good read, and a
 *      save writes only the field the owner changed;
 *   6. the bookings read is bounded to the weeks shown (and their look-back);
 *   8. review round 1 (2026-12-10): a threshold save does not redraw the tab or
 *      reset other fields; an out-of-range limit is refused, not saved as off;
 *      a typed spend figure survives a redraw; a failed spend read looks failed
 *      (no "Not connected", no box); the spend box names its month and source;
 *      cost-per-booked alerts stay hidden while bookings failed to load; repeat
 *      jobs still loading are said, and the tab redraws when they arrive.
 *
 * Synthetic data only (public repo). Zero deps.
 * Run: node tests/weekly-tab-2026-12-10.test.js
 */
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');
const K = require('./lib/src-kit');

const ZONE = process.env.TZ || '';
const T = K.suite('WEEKLY TAB' + (ZONE ? ' (device TZ=' + ZONE + ')' : ''));
const { ok, section } = T;

const H = 3600000;
const utc = (y, m, d, h, mi) => Date.UTC(y, m - 1, d, h || 0, mi || 0);
// Mon 2026-12-14 01:00 Eastern (EST = UTC-5): Sunday 22:00 in Los Angeles, Monday 15:00 in Tokyo.
const NOW = utc(2026, 12, 14, 6);
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

function boot(o) {
  o = o || {};
  const handlers = {}, winHandlers = {};
  let overlay = null, paints = 0;
  const body = { appendChild(n) { n.parentNode = body; overlay = n; }, removeChild(n) { if (overlay === n) overlay = null; n.parentNode = null; } };
  const btn = { id: 'leadSourceFixerBtn', hidden: true, getAttribute() { return null; } };
  btn.closest = () => btn;
  const inputs = {};
  const document = {
    readyState: 'complete', body,
    getElementById: (id) => (id === 'leadSourceFixerBtn' ? btn : null),
    createElement() {
      let inner = '';
      const n = { className: '', scrollTop: 0, setAttribute() {}, remove() { body.removeChild(n); } };
      Object.defineProperty(n, 'innerHTML', { get: () => inner, set: (v) => { inner = v; paints++; } });
      n.querySelector = (sel) => {
        const m = /data-lsf-spendinp="([^"]+)"/.exec(sel);
        if (!m) return null;                             // the box as drawn, with its own attributes (as a browser reads them)
        const tag = (new RegExp('<input[^>]*data-lsf-spendinp="' + m[1] + '"[^>]*>').exec(n.innerHTML) || [])[0];
        return tag ? { value: inputs[m[1]] || '', getAttribute: (a) => { const v = new RegExp(' ' + a + '="([^"]*)"').exec(tag); return v ? v[1] : null; } } : null;
      };
      return n;
    },
    addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
  };
  const calls = { appts: [], alertsLoads: 0, alertSaves: [], spendSaves: [], spendLoads: 0, monthlySpendLoads: 0 };
  const toasts = [];
  const owner = o.owner !== false;
  const win = {
    document,
    _leads: o.leads || [],
    _userClaims: o.claims || {},
    _user: { uid: 'u1' },
    _companyProfile: o.profile === undefined ? { timeZone: 'America/New_York' } : o.profile,
    NBDFlags: { enabled: (n) => n === 'leadSourceFixer', load: () => Promise.resolve() },
    NBDRevenue: { paymentsOf: () => [], status: () => 'ok', loadInvoices: async () => [] },
    NBDNumbersData: {
      isOwner: () => owner,
      loadSpend: async () => { calls.spendLoads++; return owner ? { months: o.spend || {} } : null; },
      saveSpendMonth: async (mo, key, cents) => { calls.spendSaves.push([mo, key, cents]); return true; },
    },
    NBDWeeklyData: {
      loadAppointments: async (fromMs) => { calls.appts.push(fromMs); return typeof o.appts === 'function' ? o.appts(calls.appts.length, fromMs) : (o.appts || []); },
      loadMonthlySpend: async () => { calls.spendLoads++; calls.monthlySpendLoads++; return typeof o.spendRead === 'function' ? o.spendRead(calls.monthlySpendLoads) : (owner ? JSON.parse(JSON.stringify(o.spend || {})) : null); },  // its own object, as weekly-data.js returns
      loadWeeklyAlerts: async () => { calls.alertsLoads++; return typeof o.alerts === 'function' ? o.alerts(calls.alertsLoads) : (o.alerts === undefined ? {} : o.alerts); },
      saveWeeklyAlerts: async (a) => { calls.alertSaves.push(a); return true; },
    },
    addEventListener(t, fn) { (winHandlers[t] = winHandlers[t] || []).push(fn); },
    showToast: (m, t) => toasts.push([m, t]),
    db: {}, doc: () => ({}), updateDoc: async () => {}, serverTimestamp: () => 'TS',
  };
  if (o.jobs) win.NBDJobs = o.jobs;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(NOW); }
    static now() { return NOW; }
  }
  const ctx = K.loadInVm(['docs/pro/js/weekly-logic.js', 'docs/pro/js/lead-source-fixer.js'],
    Object.assign(win, { Date: FakeDate, setTimeout: () => 0, setInterval: () => 0 }));
  const fire = (type, ev) => (handlers[type] || []).forEach((fn) => fn(ev));
  const target = (attrs, extra) => { const t = Object.assign({ id: '', getAttribute: (n) => (attrs[n] === undefined ? null : attrs[n]) }, extra || {}); t.closest = () => t; return t; };
  const e = {
    win: ctx, calls, toasts, html: () => (overlay ? overlay.innerHTML : ''), paints: () => paints,
    winFire: async (t) => { (winHandlers[t] || []).forEach((fn) => fn({ type: t })); await settle(); },
    typeIn: async (attr, key, v, more) => { fire('input', { target: target(Object.assign({ [attr]: key }, more || {}), { value: v }) }); await settle(); },
    open: async () => { ctx.NBDLeadSourceFixer.open(); await settle(); },
    tab: async (t) => { fire('click', { target: target({ 'data-lsf-tab': t }), preventDefault() {} }); await settle(); },
    act: async (a, extra) => { fire('click', { target: target(Object.assign({ 'data-lsf-act': a }, extra || {})), preventDefault() {} }); await settle(); },
    setTh: async (k, v) => {
      const el = target({ 'data-lsf-th': k }, { value: v, checked: v === true });
      fire('input', { target: el }); fire('change', { target: el }); await settle();
    },
    typeSpend: (src, v) => { inputs[src] = v; },
  };
  return e;
}
/** The week line, the leads cell of a row, the booked cell of a row. */
const weekShown = (h) => { const m = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/.exec(h); return m ? m[1] + '..' + m[2] : null; };
function rowCells(h, label) {
  const i = h.indexOf('data-label="Source">' + label + '<');
  if (i < 0) return null;
  const tr = h.slice(i, h.indexOf('</tr>', i));
  const cell = (n) => { const m = new RegExp('data-label="' + n + '">([\\s\\S]*?)</td>').exec(tr); return m ? m[1] : null; };
  return { leads: cell('Leads'), booked: cell('Booked'), spend: cell('Spend'), perBooked: cell('Per booked') };
}
const TOTAL = '<strong>All sources</strong>';

(async () => {
  section('1. the company\'s week, not the device\'s' + (ZONE ? ' (TZ=' + ZONE + ')' : ''));
  {
    const resolved = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (ZONE) ok('control: the device zone really is ' + ZONE, resolved === ZONE, resolved);
    const leads = [
      { id: 'sun', createdAt: utc(2026, 12, 14, 4, 30) },   // Sun 2026-12-13 23:30 Eastern
      { id: 'mon', createdAt: utc(2026, 12, 14, 5, 30) },   // Mon 2026-12-14 00:30 Eastern
    ];
    const e = boot({ leads });
    await e.open(); await e.tab('weekly');
    ok('Eastern company: the week shown is Mon 2026-12-14 to Sun 2026-12-20', weekShown(e.html()) === '2026-12-14..2026-12-20', weekShown(e.html()));
    ok('and it counts only the Monday 00:30 lead', (rowCells(e.html(), TOTAL) || {}).leads === '1', JSON.stringify(rowCells(e.html(), TOTAL)));
    await e.act('wk-prev');
    ok('the week before is 2026-12-07 to 2026-12-13 and holds the Sunday 23:30 lead', weekShown(e.html()) === '2026-12-07..2026-12-13' && (rowCells(e.html(), TOTAL) || {}).leads === '1');
    const none = boot({ leads, profile: null });
    await none.open(); await none.tab('weekly');
    ok('no saved zone: Eastern (America/New_York), not the device', weekShown(none.html()) === '2026-12-14..2026-12-20' && (rowCells(none.html(), TOTAL) || {}).leads === '1');
    const la = boot({ leads, profile: { timezone: 'America/Los_Angeles' } });
    await la.open(); await la.tab('weekly');
    ok('a company saved on Pacific time (older "timezone" field) gets its own week: Sunday 22:00 there, so 2026-12-07..13 with both leads',
      weekShown(la.html()) === '2026-12-07..2026-12-13' && (rowCells(la.html(), TOTAL) || {}).leads === '2', weekShown(la.html()));
    const bad = boot({ leads, profile: { timeZone: 'Not/AZone' } });
    await bad.open(); await bad.tab('weekly');
    ok('a zone that does not exist falls back to Eastern, not the device', weekShown(bad.html()) === '2026-12-14..2026-12-20');
  }

  section('2. the running week says so; alerts from the last full week, in dollars, with source names');
  {
    // Facebook spend: $3,100 in December = $100 a day, so $700 for Mon 7 to Sun 13 December.
    const leads = [
      { id: 'f1', createdAt: utc(2026, 12, 8, 15), confirmedSource: 'meta_ads' },
      { id: 'f2', createdAt: utc(2026, 12, 9, 15), confirmedSource: 'meta_ads' },
      { id: 'x1', createdAt: utc(2026, 12, 14, 5, 30) },
    ];
    const e = boot({ leads, spend: { '2026-12': { facebook: 310000 } }, appts: [{ leadId: 'f1', status: 'booked' }], alerts: { costPerBookedMaxCents: 10000, volumeDropPct: null, zeroLeadSpend: false } });
    await e.open(); await e.tab('weekly');
    const h = e.html();
    ok('the running week says it is not over and how many days are counted', /not over yet/i.test(h) && /1 of 7 days/.test(h), h.slice(0, 600));
    ok('the running week\'s spend is only the days so far: $100.00 for one day', (rowCells(h, 'Facebook / Instagram') || {}).spend === '$100.00', JSON.stringify(rowCells(h, 'Facebook / Instagram')));
    ok('alerts shown are last week\'s, said so, with dollars and the source name', /Last week/.test(h) && /2026-12-07 to 2026-12-13/.test(h)
      && /Facebook \/ Instagram: \$700 per booked inspection, over your \$100 limit\./.test(h), (h.match(/<ul class="lsf-alerts[\s\S]*?<\/ul>/) || [''])[0]);
    ok('no raw source key and no cents figure in the alert text', !/meta_ads|70000/.test((h.match(/<ul class="lsf-alerts[\s\S]*?<\/ul>/) || [''])[0]));
    await e.act('wk-prev');
    const h2 = e.html();
    ok('the full week shows its own alerts and no "not over yet" line', !/not over yet/i.test(h2) && /Facebook \/ Instagram: \$700 per booked inspection/.test(h2));
    ok('full week: booked 1, spend $700.00, $700.00 per booked', (rowCells(h2, 'Facebook / Instagram') || {}).booked === '1' && (rowCells(h2, 'Facebook / Instagram') || {}).spend === '$700.00' && (rowCells(h2, 'Facebook / Instagram') || {}).perBooked === '$700.00');
  }

  section('3. a week across two months with one month missing');
  {
    const leads = [{ id: 'f1', createdAt: utc(2026, 12, 1, 15), confirmedSource: 'meta_ads' }, { id: 'nodate', createdAt: 'not a date' }];
    const e = boot({ leads, spend: { '2026-11': { facebook: 300000 } } });
    await e.open(); await e.tab('weekly'); await e.act('wk-prev'); await e.act('wk-prev');
    const h = e.html(), r = rowCells(h, 'Facebook / Instagram') || {};
    ok('control: the week is Mon 2026-11-30 to Sun 2026-12-06', weekShown(h) === '2026-11-30..2026-12-06');
    ok('the spend cell says December 2026 is missing and shows the part entered, not "Not connected"', /December 2026/.test(r.spend || '') && /\$100\.00/.test(r.spend || '') && !/Not connected/.test(r.spend || ''), r.spend);
    ok('per lead stays blank (no partial number shown as complete)', /—/.test(rowCells(h, 'Facebook / Instagram').perBooked || ''));
    ok('the All sources spend says it is not complete', /December 2026/.test((rowCells(h, TOTAL) || {}).spend || ''), (rowCells(h, TOTAL) || {}).spend);
    ok('a lead with no readable date is reported, not dropped silently', /1 lead has no date/.test(h));
    e.typeSpend('meta_ads', '3100');
    await e.act('spend-save', { 'data-lsf-src': 'meta_ads' });
    ok('the box saves the MISSING month (2026-12), not the week\'s first month', JSON.stringify(e.calls.spendSaves) === '[["2026-12","facebook",310000]]', JSON.stringify(e.calls.spendSaves));
    ok('and the toast names December 2026, not November', e.toasts.some((t) => t[0] === 'Saved December 2026 spend') && !e.toasts.some((t) => /November/.test(t[0])), JSON.stringify(e.toasts));
  }

  section('4. owner only');
  {
    const leads = [{ id: 'a', createdAt: utc(2026, 12, 14, 5, 30) }];
    const own = boot({ leads });
    await own.open();
    ok('control: the owner sees the Weekly tab', /data-lsf-tab="weekly"/.test(own.html()));
    ok('the Review tab alone reads no weekly data (bookings, alert settings)', own.calls.appts.length === 0 && own.calls.alertsLoads === 0);
    await own.tab('weekly');
    ok('control: opening Weekly reads them, once each', own.calls.appts.length === 1 && own.calls.alertsLoads === 1);
    const adm = boot({ leads, owner: false, claims: { role: 'company_admin', companyId: 'co1' } });
    await adm.open();
    ok('control: a company_admin can open the source fixer itself', /data-lsf-tab="review"/.test(adm.html()));
    ok('a company_admin who is not the owner sees no Weekly tab', !/data-lsf-tab="weekly"/.test(adm.html()));
    await adm.tab('weekly');
    ok('and asking for it anyway shows no weekly data and reads nothing owner-only', !/Per booked|lsf-alerts|Alerts/.test(adm.html()) && adm.calls.appts.length === 0 && adm.calls.alertsLoads === 0 && adm.calls.alertSaves.length === 0);
  }

  section('5. failed reads look failed; saves only what changed');
  {
    const leads = [{ id: 'a', createdAt: utc(2026, 12, 14, 5, 30) }];
    const e = boot({ leads, alerts: (n) => (n === 1 ? null : { costPerBookedMaxCents: 15000, volumeDropPct: 30, zeroLeadSpend: true }) });
    await e.open(); await e.tab('weekly');
    ok('a failed alert-settings read says so', /Could not load your alert settings\. Try again\./.test(e.html()));
    await e.setTh('volumeDropPct', '25');
    ok('and nothing is saved over the real settings while it is failed', e.calls.alertSaves.length === 0);
    await e.act('wk-retry');
    ok('Try again reads them again and shows the saved values', e.calls.alertsLoads === 2 && /value="150"/.test(e.html()) && /value="30"/.test(e.html()) && !/Could not load your alert settings/.test(e.html()));
    await e.setTh('volumeDropPct', '25');
    ok('a change saves only that field', JSON.stringify(e.calls.alertSaves) === '[{"volumeDropPct":25}]', JSON.stringify(e.calls.alertSaves));
    await e.setTh('costPerBookedMaxCents', '');
    ok('blanking a field turns just that alert off', JSON.stringify(e.calls.alertSaves[1]) === '{"costPerBookedMaxCents":null}', JSON.stringify(e.calls.alertSaves[1]));

    const b = boot({ leads: [{ id: 'a', createdAt: utc(2026, 12, 14, 5, 30), inspectionDate: '2026-12-16' }], appts: (n) => (n === 1 ? null : [{ leadId: 'a', status: 'booked' }]) });
    await b.open(); await b.tab('weekly');
    const h = b.html(), t = rowCells(h, TOTAL) || {};
    ok('a failed bookings read says so, and Booked is blank, never 0', /Could not load bookings/.test(h) && t.booked === '—' && t.perBooked === '—', JSON.stringify(t));
    await b.act('wk-retry');
    ok('Try again reads the bookings and fills Booked in', (rowCells(b.html(), TOTAL) || {}).booked === '1');
  }

  section('6. the bookings read is bounded to the weeks shown');
  {
    const e = boot({ leads: [] });
    await e.open(); await e.tab('weekly');
    const startThis = utc(2026, 12, 14, 5);      // Mon 2026-12-14 00:00 Eastern
    const WEEK = 7 * 24 * H;
    // last week's Monday (the running week shows last week's alerts) less the 8-week look-back: Mon 2026-10-12 00:00 EDT
    ok('the first read starts at last week\'s look-back, Monday 00:00 Eastern 8 weeks before last week', e.calls.appts.length === 1 && e.calls.appts[0] === utc(2026, 10, 12, 4) && startThis - WEEK > e.calls.appts[0], String(e.calls.appts));
    await e.act('wk-prev');
    ok('last week is already covered: no new read', e.calls.appts.length === 1);
    await e.act('wk-prev');
    ok('going one more week back reads from that week\'s look-back', e.calls.appts.length === 2 && e.calls.appts[1] === utc(2026, 10, 5, 4), String(e.calls.appts));
    await e.act('wk-next'); await e.act('wk-next');
    ok('coming back reads nothing new', e.calls.appts.length === 2);
  }

  section('8. review round 1');
  {
    const leads = [
      { id: 'f1', createdAt: utc(2026, 12, 8, 15), confirmedSource: 'meta_ads' },
      { id: 'f2', createdAt: utc(2026, 12, 9, 15), confirmedSource: 'meta_ads' },
      { id: 'n1', createdAt: utc(2026, 12, 14, 5, 30), confirmedSource: 'nextdoor' },
    ];
    const saved = { costPerBookedMaxCents: 15000, volumeDropPct: 30, zeroLeadSpend: false };
    const e = boot({ leads, alerts: () => Object.assign({}, saved) });
    await e.open(); await e.tab('weekly');
    await e.typeIn('data-lsf-th', 'volumeDropPct', '4');                       // half typed, not left yet
    const before = e.paints();
    await e.setTh('costPerBookedMaxCents', '250');
    ok('control: the cost limit is saved', JSON.stringify(e.calls.alertSaves) === '[{"costPerBookedMaxCents":25000}]', JSON.stringify(e.calls.alertSaves));
    ok('a threshold save does not redraw the tab (focus and the keyboard stay put)', e.paints() === before, before + ' -> ' + e.paints());
    await e.tab('weekly');
    ok('and the half-typed "Leads down by" value is not reset to the saved one', /data-lsf-th="volumeDropPct" value="4"/.test(e.html()), (e.html().match(/data-lsf-th="volumeDropPct"[^>]*/) || [''])[0]);

    const r = boot({ leads, alerts: () => Object.assign({}, saved) });
    await r.open(); await r.tab('weekly');
    await r.setTh('volumeDropPct', '150');
    await r.setTh('costPerBookedMaxCents', '2000000');
    await r.setTh('costPerBookedMaxCents', '1e400');
    await r.setTh('costPerBookedMaxCents', '-5');
    ok('an out-of-range limit (150%, $2,000,000, 1e400, -5) is not saved (it would turn the alert off)', r.calls.alertSaves.length === 0, JSON.stringify(r.calls.alertSaves));
    ok('the owner is told why', r.toasts.length === 4 && r.toasts.every((t) => /between|from/i.test(t[0])), JSON.stringify(r.toasts));
    await r.tab('weekly');
    ok('and the boxes show the saved limits again', /data-lsf-th="volumeDropPct" value="30"/.test(r.html()) && /data-lsf-th="costPerBookedMaxCents" value="150"/.test(r.html()));
    await r.setTh('volumeDropPct', '');
    ok('negative control: emptying a box still turns that alert off', JSON.stringify(r.calls.alertSaves) === '[{"volumeDropPct":null}]', JSON.stringify(r.calls.alertSaves));

    const s = boot({ leads, alerts: () => Object.assign({}, saved) });
    await s.open(); await s.tab('weekly');
    ok('the spend box names its month on screen, not only to a screen reader', /Not connected\. Enter the December 2026 total/.test((rowCells(s.html(), 'Nextdoor') || {}).spend || ''), (rowCells(s.html(), 'Nextdoor') || {}).spend);
    const saveLabels = (s.html().match(/data-lsf-act="spend-save"[^>]*aria-label="([^"]*)"/g) || []).map((x) => /aria-label="([^"]*)"/.exec(x)[1]);
    ok('each Save button names its source', saveLabels.length === 1 && saveLabels[0] === 'Save Nextdoor spend for December 2026', JSON.stringify(saveLabels));
    await s.typeIn('data-lsf-spendinp', 'nextdoor', '420', { 'data-lsf-spendmo': '2026-12' });
    await s.tab('weekly');
    ok('a spend figure typed but not saved survives a redraw', /data-lsf-spendinp="nextdoor"[^>]*value="420"|value="420"[^>]*data-lsf-spendinp="nextdoor"/.test(s.html()), (s.html().match(/<input[^>]*data-lsf-spendinp[^>]*>/) || [''])[0]);

    const f = boot({ leads, spend: { '2026-12': { facebook: 310000 } }, spendRead: () => null, alerts: () => ({ costPerBookedMaxCents: 100, volumeDropPct: null, zeroLeadSpend: true }) });
    await f.open(); await f.tab('weekly'); await f.act('wk-prev');
    const fh = f.html();
    ok('a failed spend read says so', /Could not load spend/.test(fh), fh.slice(0, 900));
    const table = (fh.match(/<table[\s\S]*?<\/table>/) || [''])[0];
    ok('and shows no "Not connected" and no box to re-enter a month over the real figure', /Facebook \/ Instagram/.test(table) && !/Not connected/.test(table) && !/data-lsf-spendinp/.test(fh), table);
    ok('and raises no spend alert', !/<ul class="lsf-alerts/.test(fh));
    const reads = f.calls.monthlySpendLoads;
    await f.act('wk-retry');
    ok('Try again reads the spend again (the Weekly read, counted on its own)', f.calls.monthlySpendLoads === reads + 1, reads + ' -> ' + f.calls.monthlySpendLoads);

    const b = boot({ leads, spend: { '2026-12': { facebook: 310000 } }, appts: () => null, alerts: () => ({ costPerBookedMaxCents: 10000, volumeDropPct: null, zeroLeadSpend: false }) });
    await b.open(); await b.tab('weekly'); await b.act('wk-prev');
    const bh = b.html();
    ok('control: the bookings read failed', /Could not load bookings/.test(bh));
    const alertList = (bh.match(/<ul class="lsf-alerts[\s\S]*?<\/ul>/) || [''])[0];
    ok('while bookings failed to load, no cost-per-booked alert is shown', !/no inspections booked|per booked inspection/.test(alertList), alertList);

    let loaded = 0;
    const j = boot({ leads, jobs: { forLead: () => [], loadedAt: () => loaded } });
    await j.open(); await j.tab('weekly');
    ok('repeat jobs still loading: the tab says so', /still loading/i.test(j.html()));
    loaded = 1;
    const p0 = j.paints();
    await j.winFire('nbd:jobs-loaded');
    ok('and redraws when they arrive', j.paints() > p0 && !/still loading/i.test(j.html()));
  }

  if (!ZONE) {
    section('7. the same checks on a Pacific and a Tokyo device');
    for (const tz of ['America/Los_Angeles', 'Asia/Tokyo']) {
      const r = spawnSync(process.execPath, [path.join(__dirname, path.basename(__filename))], { env: Object.assign({}, process.env, { TZ: tz }), encoding: 'utf8' });
      const failedLines = String(r.stdout).split('\n').filter((l) => /✗/.test(l));
      ok('TZ=' + tz + ': every check passes (exit ' + r.status + ')', r.status === 0 && /✓/.test(r.stdout), failedLines.join(' | ') || String(r.stderr).slice(0, 400));
    }
  }
  T.done();
})().catch((err) => { console.log('  ✗ threw: ' + (err && err.stack)); process.exitCode = 1; });
