/**
 * tests/weekly-review-round2-2026-12-10.test.js — fixes from the second review
 * round on the Weekly tab (docs/pro/js/lead-source-fixer.js and
 * docs/pro/js/weekly-logic.js, the REAL files in a vm with a fake DOM; the
 * server copy functions/weekly-logic.js for the math).
 *
 * Pins, by behaviour (no source-text pins):
 *   1. saving an alert setting redraws the alerts list (and only that): a new
 *      limit shows its alert at once, turning the zero-lead flag off removes its
 *      alert; a refused or failed save shows the saved value again IN THE BOX
 *      ('0' and '$0.004' are refused, never saved as "off");
 *   2. a spend figure typed but not saved belongs to its source AND its month:
 *      it is never pre-filled into another month's box for the same source;
 *   3. the modal's own start-up spend read (NBDNumbersData.loadSpend, which
 *      answers a failed read with "nothing entered") never undoes the Weekly
 *      tab's own good spend read;
 *   4. Try again after a failed spend read reads spend again (its own counter)
 *      and shows it;
 *   5. reads still in flight: "Loading the week…" while spend loads; going two
 *      weeks back while the first bookings read runs reads the earlier window
 *      once it lands; no "saved without the referrer" message when the save
 *      failed;
 *   6. repeat-customer jobs not loaded say they may also have failed to load;
 *   7. weekly-logic (both copies): a new job for an imported customer in the
 *      week of the import is a new lead; a promoted prospect's same-week job is
 *      not a second lead; the bookings look-back is in the company's zone;
 *   8. a spend Save saves the month its box shows, even when the clock has
 *      crossed into a new week (and month) between showing the box and Save;
 *   9. in a week across two months (November entered, December missing) the
 *      Save writes the month the box shows (December), never the Monday's, and
 *      the row then shows the whole week; a box without its month attribute
 *      works the missing month out again;
 *  10. a refused spend save says so, claims nothing, and keeps the typed figure
 *      (the Report tab shows no figure either);
 *  11. right after a Save, with no other action, the box is gone and the row
 *      shows the figure (both spend copies updated, the tab repainted); the
 *      month's other spend stays; Facebook is kept under its spend key;
 *  12. Save on an empty, zero or negative box writes nothing;
 *  13. dollars with cents save to the right cent (19.99 is 1999 cents);
 *  14. after a Weekly Save the Report tab shows that source's ad spend, keeps
 *      the month's other spend, and Facebook lands under its spend key;
 *  15. closing and reopening the modal reads the Weekly spend again;
 *  16. Angi / HomeAdvisor saves under one plain key, "angi".
 *
 * The two spend reads (NBDNumbersData.loadSpend for the Report tab,
 * NBDWeeklyData.loadMonthlySpend for the Weekly tab) return separate objects,
 * as they do in production, so a Save that updates only one copy is caught.
 *
 * Synthetic data only (public repo). Zero deps.
 * Run: node tests/weekly-review-round2-2026-12-10.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');

const T = K.suite('WEEKLY: review round 2 fixes (2026-12-10)');
const { ok, section } = T;

const utc = (y, m, d, h, mi) => Date.UTC(y, m - 1, d, h || 0, mi || 0);
// Mon 2026-12-14 01:00 Eastern: the running week is Dec 14-20, last full week Dec 7-13.
const NOW = utc(2026, 12, 14, 6);
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }
function defer() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }

function boot(o) {
  o = o || {};
  const handlers = {}, winHandlers = {};
  let overlay = null, paints = 0, now = o.now || NOW;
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
        if (m) {                                         // the box as drawn, with its own attributes
          const tag = (new RegExp('<input[^>]*data-lsf-spendinp="' + m[1] + '"[^>]*>').exec(inner) || [])[0];
          if (!tag) return null;
          return { value: inputs[m[1]] || '', getAttribute: (n) => { const a = new RegExp(' ' + n + '="([^"]*)"').exec(tag); return a && !o.noSpendMo ? a[1] : null; } };
        }
        if (/data-lsf-alerts/.test(sel)) {               // one region of the page, redrawn on its own
          const open = /<div[^>]*data-lsf-alerts="1"[^>]*>/.exec(inner);
          if (!open) return null;
          const at = open.index + open[0].length;
          return {
            get innerHTML() { return inner.slice(at, inner.indexOf('</div>', at)); },
            set innerHTML(v) { inner = inner.slice(0, at) + v + inner.slice(inner.indexOf('</div>', at)); },
          };
        }
        return null;
      };
      return n;
    },
    addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
  };
  const calls = { appts: [], alertsLoads: 0, alertSaves: [], spendSaves: [], numbersSpendLoads: 0, monthlySpendLoads: 0, writes: [] };
  const toasts = [];
  const win = {
    document,
    _leads: o.leads || [],
    _userClaims: {},
    _user: { uid: 'u1' },
    _companyProfile: { timeZone: 'America/New_York' },
    NBDFlags: { enabled: (n) => n === 'leadSourceFixer', load: () => Promise.resolve() },
    NBDRevenue: { paymentsOf: (inv) => inv.pays || [], status: () => 'ok', loadInvoices: o.loadInvoices || (async () => o.invoices || []) },
    NBDNumbersData: {
      isOwner: () => true,
      loadSpend: async () => { calls.numbersSpendLoads++; return { months: o.numbersSpend === undefined ? (o.spend || {}) : o.numbersSpend }; },
      saveSpendMonth: async (mo, key, cents) => { calls.spendSaves.push([mo, key, cents]); return o.saveSpendOk !== false; },
    },
    NBDWeeklyData: {
      loadAppointments: (fromMs) => { calls.appts.push(fromMs); return typeof o.appts === 'function' ? o.appts(calls.appts.length, fromMs) : Promise.resolve(o.appts || []); },
      loadMonthlySpend: () => { calls.monthlySpendLoads++; return typeof o.monthlySpend === 'function' ? o.monthlySpend(calls.monthlySpendLoads) : Promise.resolve(JSON.parse(JSON.stringify(o.spend || {}))); },  // its own object, as in production
      loadWeeklyAlerts: async () => { calls.alertsLoads++; return Object.assign({}, o.alerts || {}); },
      saveWeeklyAlerts: async (a) => { calls.alertSaves.push(a); return o.saveOk !== false; },
    },
    addEventListener(t, fn) { (winHandlers[t] = winHandlers[t] || []).push(fn); },
    showToast: (m, t) => toasts.push([m, t]),
    db: {}, doc: (db, c, id) => ({ c, id }), serverTimestamp: () => 'TS',
    updateDoc: o.updateDoc || (async (ref, patch) => { calls.writes.push(patch); }),
  };
  if (o.jobs) win.NBDJobs = o.jobs;
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const ctx = K.loadInVm(['docs/pro/js/weekly-logic.js', 'docs/pro/js/lead-source-fixer.js'],
    Object.assign(win, { Date: FakeDate, setTimeout: () => 0, setInterval: () => 0 }));
  const fire = (type, ev) => (handlers[type] || []).forEach((fn) => fn(ev));
  const target = (attrs, extra) => { const t = Object.assign({ id: '', getAttribute: (n) => (attrs[n] === undefined ? null : attrs[n]) }, extra || {}); t.closest = () => t; return t; };
  return {
    calls, toasts, html: () => (overlay ? overlay.innerHTML : ''), paints: () => paints,
    open: async () => { ctx.NBDLeadSourceFixer.open(); await settle(); },
    tab: async (t) => { fire('click', { target: target({ 'data-lsf-tab': t }), preventDefault() {} }); await settle(); },
    act: async (a, extra) => { fire('click', { target: target(Object.assign({ 'data-lsf-act': a }, extra || {})), preventDefault() {} }); await settle(); },
    pick: async (k) => { fire('click', { target: target({ 'data-lsf-pick': k }), preventDefault() {} }); await settle(); },
    typeIn: async (attrs, v) => { fire('input', { target: target(attrs, { value: v }) }); await settle(); },
    /** Type into a threshold box and leave it; returns the element so a test can read what the box shows. */
    setTh: async (k, v) => {
      const el = target({ 'data-lsf-th': k }, { value: v, checked: v === true });
      fire('input', { target: el }); fire('change', { target: el }); await settle();
      return el;
    },
    typeSpend: (src, v) => { inputs[src] = v; },
    setNow: (ms) => { now = ms; },
  };
}
const weekShown = (h) => { const m = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/.exec(h); return m ? m[1] + '..' + m[2] : null; };
function rowCells(h, label) {
  const i = h.indexOf('data-label="Source">' + label + '<');
  if (i < 0) return null;
  const tr = h.slice(i, h.indexOf('</tr>', i));
  const cell = (n) => { const m = new RegExp('data-label="' + n + '">([\\s\\S]*?)</td>').exec(tr); return m ? m[1] : null; };
  return { leads: cell('Leads'), booked: cell('Booked'), spend: cell('Spend'), perBooked: cell('Per booked') };
}
const alertList = (h) => (h.match(/<ul class="lsf-alerts[\s\S]*?<\/ul>/) || [''])[0];
const table = (h) => (h.match(/<table[\s\S]*?<\/table>/) || [''])[0];
const spendInput = (h, src) => (h.match(new RegExp('<input[^>]*data-lsf-spendinp="' + src + '"[^>]*>')) || [''])[0];
const reportRow = (h, label) => { const i = h.indexOf('data-label="Source">' + label + '<'); return i < 0 ? '' : h.slice(i, h.indexOf('</tr>', i)); };
const FB = 'Facebook / Instagram';

(async () => {
  section('1. saving an alert setting redraws the alerts list');
  {
    // Facebook $3,100 in December = $700 for Dec 7-13; 2 leads, 1 booked = $700 per booked. Google Local Services $70 that week, no leads.
    const leads = [
      { id: 'f1', createdAt: utc(2026, 12, 8, 15), confirmedSource: 'meta_ads' },
      { id: 'f2', createdAt: utc(2026, 12, 9, 15), confirmedSource: 'meta_ads' },
    ];
    const base = { leads, spend: { '2026-12': { facebook: 310000, google_lsa: 31000 } }, appts: [{ leadId: 'f1', status: 'booked' }] };
    const e = boot(Object.assign({ alerts: { costPerBookedMaxCents: null, volumeDropPct: null, zeroLeadSpend: false } }, base));
    await e.open(); await e.tab('weekly');
    ok('control: no alert while every alert is off', alertList(e.html()) === '');
    const p0 = e.paints();
    await e.setTh('costPerBookedMaxCents', '100');
    ok('control: the $100 limit is saved', JSON.stringify(e.calls.alertSaves) === '[{"costPerBookedMaxCents":10000}]', JSON.stringify(e.calls.alertSaves));
    ok('its alert shows at once, without pressing Earlier or Later', /Facebook \/ Instagram: \$700 per booked inspection, over your \$100 limit\./.test(alertList(e.html())), alertList(e.html()) || e.html().slice(-1500));
    ok('and the tab is not redrawn (focus and half-typed boxes stay put)', e.paints() === p0, p0 + ' -> ' + e.paints());
    await e.setTh('zeroLeadSpend', true);
    ok('ticking "Flag spend with zero leads" shows the Google Local Services alert at once', /Google Local Services: \$70 spent, no leads that week\./.test(alertList(e.html())), alertList(e.html()));
    await e.setTh('zeroLeadSpend', false);
    ok('unticking it removes that alert', !/Google Local Services: \$70 spent/.test(e.html()) && /over your \$100 limit/.test(alertList(e.html())), alertList(e.html()));

    const f = boot(Object.assign({ alerts: { costPerBookedMaxCents: 15000, volumeDropPct: 30, zeroLeadSpend: false }, saveOk: false }, base));
    await f.open(); await f.tab('weekly');
    const el = await f.setTh('costPerBookedMaxCents', '100');
    ok('control: the save was tried and failed', f.calls.alertSaves.length === 1 && /Could not save the alert settings/.test((f.toasts[0] || [])[0] || ''), JSON.stringify(f.toasts));
    ok('a failed save puts the saved $150 back in the box itself', el.value === '150', el.value);
    ok('and no alert uses the unsaved $100 limit', !/over your \$100 limit/.test(f.html()) && /over your \$150 limit/.test(alertList(f.html())), alertList(f.html()));

    const z = boot(Object.assign({ alerts: { costPerBookedMaxCents: 15000, volumeDropPct: 30, zeroLeadSpend: false } }, base));
    await z.open(); await z.tab('weekly');
    const pct = await z.setTh('volumeDropPct', '0');
    const cost = await z.setTh('costPerBookedMaxCents', '0.004');
    ok('"0" percent and "$0.004" are refused, never saved as "off"', z.calls.alertSaves.length === 0 && z.toasts.length === 2, JSON.stringify([z.calls.alertSaves, z.toasts]));
    ok('and each box shows its saved value again', pct.value === '30' && cost.value === '150', pct.value + ' / ' + cost.value);
  }

  section('2. a typed spend figure stays with its month');
  {
    const leads = [
      { id: 'f0', createdAt: utc(2026, 11, 24, 15), confirmedSource: 'meta_ads' },
      { id: 'f1', createdAt: utc(2026, 12, 8, 15), confirmedSource: 'meta_ads' },
    ];
    const e = boot({ leads, spend: {} });
    await e.open(); await e.tab('weekly'); await e.act('wk-prev');
    ok('control: week 2026-12-07..13 asks for the December total', weekShown(e.html()) === '2026-12-07..2026-12-13' && /Enter the December 2026 total/.test((rowCells(e.html(), FB) || {}).spend || ''));
    await e.typeIn({ 'data-lsf-spendinp': 'meta_ads', 'data-lsf-spendmo': '2026-12' }, '500');
    await e.act('wk-prev'); await e.act('wk-prev');
    const nov = (rowCells(e.html(), FB) || {}).spend || '';
    ok('control: week 2026-11-23..29 asks for the November total', weekShown(e.html()) === '2026-11-23..2026-11-29' && /Enter the November 2026 total/.test(nov), nov);
    ok('the December figure is not pre-filled into the November box', spendInput(e.html(), 'meta_ads') && !/value=/.test(spendInput(e.html(), 'meta_ads')), spendInput(e.html(), 'meta_ads'));
    await e.act('wk-next'); await e.act('wk-next');
    ok('negative control: back on the December week the typed 500 is still there', /value="500"/.test(spendInput(e.html(), 'meta_ads')), spendInput(e.html(), 'meta_ads'));
  }

  section('3. the start-up spend read never undoes the Weekly tab\'s own');
  {
    const leads = [
      { id: 'f1', createdAt: utc(2026, 12, 8, 15), confirmedSource: 'meta_ads' },
      { id: 'f2', createdAt: utc(2026, 12, 9, 15), confirmedSource: 'meta_ads' },
    ];
    const inv = defer();
    // numbers-data answers a failed read with { months: {} } (and keeps it for 60 s); the Weekly read is good.
    const e = boot({ leads, loadInvoices: () => inv.promise, numbersSpend: {}, spend: { '2026-12': { facebook: 310000 } } });
    await e.open();
    ok('control: payments are still loading', /Loading payments/.test(e.html()));
    await e.tab('weekly');
    ok('control: the Weekly tab read its spend', e.calls.monthlySpendLoads === 1);
    inv.resolve([]); await settle();
    ok('control: the start-up read finished after it', e.calls.numbersSpendLoads === 1 && !/Loading payments/.test(e.html()));
    const r = rowCells(e.html(), FB) || {};
    ok('the Weekly tab still shows the real spend ($100.00 for the one day so far)', r.spend === '$100.00', r.spend);
    ok('with no "Not connected" and no box to type over it', !/Not connected/.test(table(e.html())) && !/data-lsf-spendinp/.test(e.html()), table(e.html()));
    await e.act('wk-prev');
    ok('and the full week shows $700.00', (rowCells(e.html(), FB) || {}).spend === '$700.00', (rowCells(e.html(), FB) || {}).spend);
  }

  section('4. Try again after a failed spend read');
  {
    const leads = [{ id: 'f1', createdAt: utc(2026, 12, 8, 15), confirmedSource: 'meta_ads' }, { id: 'f2', createdAt: utc(2026, 12, 9, 15), confirmedSource: 'meta_ads' }];
    const e = boot({ leads, monthlySpend: (n) => Promise.resolve(n === 1 ? null : { '2026-12': { facebook: 310000 } }) });
    await e.open(); await e.tab('weekly');
    ok('control: the first spend read failed and says so', /Could not load spend/.test(e.html()) && e.calls.monthlySpendLoads === 1);
    await e.act('wk-retry');
    ok('Try again reads spend once more', e.calls.monthlySpendLoads === 2, String(e.calls.monthlySpendLoads));
    await e.act('wk-prev');
    ok('and shows it: $700.00, no "Could not load spend"', (rowCells(e.html(), FB) || {}).spend === '$700.00' && !/Could not load spend/.test(e.html()), (rowCells(e.html(), FB) || {}).spend);
  }

  section('5. reads still in flight');
  {
    const leads = [{ id: 'f1', createdAt: utc(2026, 12, 14, 5, 30), confirmedSource: 'meta_ads' }];
    const sp = defer();
    const e = boot({ leads, monthlySpend: () => sp.promise });
    await e.open(); await e.tab('weekly');
    await e.act('wk-prev');                              // a redraw while only the spend read is still out
    ok('control: bookings and alert settings are in, spend is not', e.calls.appts.length === 1 && e.calls.alertsLoads === 1 && e.calls.monthlySpendLoads === 1);
    ok('while spend is loading the tab says "Loading the week…", with no "Not connected" box', /Loading the week…/.test(e.html()) && !/Not connected|data-lsf-spendinp/.test(e.html()), e.html().slice(-400));
    sp.resolve({ '2026-12': { facebook: 310000 } }); await settle();
    ok('control: then the spend shows', (rowCells(e.html(), FB) || {}).spend === '$700.00', (rowCells(e.html(), FB) || {}).spend);

    const first = defer();
    const b = boot({ leads, appts: (n) => (n === 1 ? first.promise : Promise.resolve([])) });
    await b.open(); await b.tab('weekly');
    await b.act('wk-prev'); await b.act('wk-prev');
    ok('control: one bookings read so far, from Mon 2026-10-12', b.calls.appts.length === 1 && b.calls.appts[0] === utc(2026, 10, 12, 4), String(b.calls.appts));
    first.resolve([]); await settle();
    ok('when it lands, the earlier week\'s look-back is read: Mon 2026-10-05 00:00 Eastern', b.calls.appts.length === 2 && b.calls.appts[1] === utc(2026, 10, 5, 4), String(b.calls.appts));

    const payer = [{ id: 'L1', firstName: 'Test', lastName: 'Payer', source: 'Web' }];
    const invoices = [{ leadId: 'L1', pays: [{ at: utc(2026, 11, 2), amount: 500 }] }];
    const bad = boot({ leads: payer, invoices, updateDoc: async () => { throw Object.assign(new Error('denied'), { code: 'permission-denied' }); } });
    await bad.open();
    await bad.typeIn({ 'data-lsf-referrer': '1' }, 'Neighbor Test');
    await bad.pick('nextdoor');
    ok('control: the failed save says so', bad.toasts.some((t) => /Could not save/.test(t[0])), JSON.stringify(bad.toasts));
    ok('a failed save shows no "Saved without the referrer name"', !bad.toasts.some((t) => /Saved without the referrer/.test(t[0])), JSON.stringify(bad.toasts));
    const good = boot({ leads: payer.map((l) => Object.assign({}, l)), invoices });
    await good.open();
    await good.typeIn({ 'data-lsf-referrer': '1' }, 'Neighbor Test');
    await good.pick('nextdoor');
    ok('negative control: a good save does say it', good.toasts.some((t) => /Saved without the referrer/.test(t[0])), JSON.stringify(good.toasts));
  }

  section('6. repeat-customer jobs not loaded');
  {
    const e = boot({ leads: [{ id: 'a', createdAt: utc(2026, 12, 14, 5, 30) }], jobs: { forLead: () => [], loadedAt: () => 0 } });
    await e.open(); await e.tab('weekly');
    ok('the tab says they may not have loaded at all, and the count may be low', /could not be read/i.test(e.html()) && /may be low/i.test(e.html()), (e.html().match(/<p[^>]*>Repeat-customer[^<]*<\/p>/) || [''])[0]);
  }

  section('7. weekly-logic (both copies)');
  for (const rel of ['docs/pro/js/weekly-logic.js', 'functions/weekly-logic.js']) {
    const W = require(path.join(K.ROOT, rel));
    const TZ = 'America/New_York', LATER = utc(2027, 1, 20, 12);
    const KEYS = ['referral', 'door_knock', 'google_lsa'];
    const isKey = (k) => KEYS.indexOf(k) >= 0;
    const rowOf = (rep, k) => rep.rows.filter((r) => r.source === k)[0] || null;
    // Imported Mon Dec 7 (data-import.js stamps createdAt and importedAt now, meter 'import'); a new job Wed Dec 9.
    const imp = [{ id: 'I', confirmedSource: 'referral', createdAt: utc(2026, 12, 7, 15), importedAt: utc(2026, 12, 7, 15), meter: 'import' }];
    const r = W.weekReport({ leads: imp, jobsByLead: { I: [{ id: 'j', origin: 'add_job', createdAt: utc(2026, 12, 9, 15) }] }, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey, nowMs: LATER });
    ok(rel + ': an imported customer\'s new job in the week of the import is 1 new lead', r.total.leads === 1 && r.imported === 1 && rowOf(r, 'referral') && rowOf(r, 'referral').repeat === 1, JSON.stringify([r.total, r.imported, r.rows]));
    const r0 = W.weekReport({ leads: imp, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey, nowMs: LATER });
    ok(rel + ': negative control: the import alone is no new lead', r0.total.leads === 0 && r0.imported === 1);
    // A door-knock prospect created in October, promoted Wed Dec 9, a job added Thu Dec 10.
    const pro = [{ id: 'P', confirmedSource: 'door_knock', createdAt: utc(2026, 10, 5, 15), promotedAt: utc(2026, 12, 9, 15) }];
    const p = W.weekReport({ leads: pro, jobsByLead: { P: [{ id: 'k', origin: 'add_job', createdAt: utc(2026, 12, 10, 15) }] }, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey, nowMs: LATER });
    ok(rel + ': a promoted prospect with a job the same week is 1 lead, not 2', p.total.leads === 1 && rowOf(p, 'door_knock') && rowOf(p, 'door_knock').repeat === 0, JSON.stringify(p.rows));
    ok(rel + ': the bookings look-back is in the company zone: Mon 2026-10-12 00:00 Pacific for a Pacific company',
      W.bookingsFromMs('2026-12-07', 'America/Los_Angeles') === utc(2026, 10, 12, 7), String(W.bookingsFromMs('2026-12-07', 'America/Los_Angeles')));
  }

  section('8. a spend Save saves the month its box shows');
  {
    // Sun 2027-01-03 23:58 Eastern: the running week is Dec 28 - Jan 3, its Nextdoor box asks for December.
    const leads = [{ id: 'n1', createdAt: utc(2026, 12, 29, 15), confirmedSource: 'nextdoor' }];
    const e = boot({ leads, spend: {}, now: utc(2027, 1, 4, 4, 58) });
    await e.open(); await e.tab('weekly');
    const box = spendInput(e.html(), 'nextdoor');
    ok('control: week 2026-12-28..2027-01-03, the Nextdoor box asks for December 2026', weekShown(e.html()) === '2026-12-28..2027-01-03' && /data-lsf-spendmo="2026-12"/.test(box), weekShown(e.html()) + ' ' + box);
    await e.typeIn({ 'data-lsf-spendinp': 'nextdoor', 'data-lsf-spendmo': '2026-12' }, '900');
    e.typeSpend('nextdoor', '900');
    e.setNow(utc(2027, 1, 4, 5, 2));                     // Mon 00:02 Eastern: a new week, a new month
    await e.act('spend-save', { 'data-lsf-src': 'nextdoor' });
    ok('the Save writes December 2026, the month the box showed', JSON.stringify(e.calls.spendSaves) === '[["2026-12","nextdoor",90000]]', JSON.stringify(e.calls.spendSaves));
    ok('the toast names December 2026', e.toasts.some((t) => t[0] === 'Saved December 2026 spend'), JSON.stringify(e.toasts));
    await e.act('wk-prev');
    const back = spendInput(e.html(), 'nextdoor');
    ok('once December is saved, the previous week shows no box still holding 900',!/value="900"/.test(back) && (rowCells(e.html(), 'Nextdoor') || {}).spend !== null, back || (rowCells(e.html(), 'Nextdoor') || {}).spend);

    const s = boot({ leads, spend: {}, now: utc(2027, 1, 4, 4, 58) });
    await s.open(); await s.tab('weekly');
    s.typeSpend('nextdoor', '900');
    await s.act('spend-save', { 'data-lsf-src': 'nextdoor' });
    const f = boot({ leads, spend: {}, now: utc(2027, 1, 4, 4, 58), noSpendMo: true });
    await f.open(); await f.tab('weekly');
    f.typeSpend('nextdoor', '900');
    await f.act('spend-save', { 'data-lsf-src': 'nextdoor' });
    ok('a box without its month attribute still saves the week\'s month (no crash)', JSON.stringify(f.calls.spendSaves) === '[["2026-12","nextdoor",90000]]', JSON.stringify([f.calls.spendSaves, f.toasts]));
    ok('negative control: a Save in the same week saves December 2026 too', JSON.stringify(s.calls.spendSaves) === '[["2026-12","nextdoor",90000]]' && s.toasts.some((t) => t[0] === 'Saved December 2026 spend'), JSON.stringify([s.calls.spendSaves, s.toasts]));
  }

  // One Nextdoor lead early in the running week (Mon 2026-12-14 00:30 Eastern), no spend entered.
  const ND = [{ id: 'n1', createdAt: utc(2026, 12, 14, 5, 30), confirmedSource: 'nextdoor' }];

  section('9. a week across two months: the Save writes the month its box shows');
  {
    // Week Mon 2026-11-30 .. Sun 2026-12-06: November entered, December missing. The Monday's month is November.
    const leads = [{ id: 'f1', createdAt: utc(2026, 12, 1, 15), confirmedSource: 'meta_ads' }];
    const e = boot({ leads, spend: { '2026-11': { facebook: 300000 } } });
    await e.open(); await e.tab('weekly'); await e.act('wk-prev'); await e.act('wk-prev');
    const box = spendInput(e.html(), 'meta_ads');
    ok('control: week 2026-11-30..2026-12-06, the box asks for December 2026', weekShown(e.html()) === '2026-11-30..2026-12-06' && /data-lsf-spendmo="2026-12"/.test(box) && /Enter the December 2026 total/.test((rowCells(e.html(), FB) || {}).spend || ''), weekShown(e.html()) + ' ' + box);
    e.typeSpend('meta_ads', '3100');
    await e.act('spend-save', { 'data-lsf-src': 'meta_ads' });
    ok('the Save writes December 2026, never over the November figure', JSON.stringify(e.calls.spendSaves) === '[["2026-12","facebook",310000]]', JSON.stringify(e.calls.spendSaves));
    ok('the toast names December 2026', e.toasts.some((t) => t[0] === 'Saved December 2026 spend') && !e.toasts.some((t) => /November/.test(t[0])), JSON.stringify(e.toasts));
    // November $3,000 / 30 days x 1 day + December $3,100 / 31 days x 6 days = $700.00, shown at once.
    const after = (rowCells(e.html(), FB) || {}).spend || '';
    ok('right after the Save the row shows the whole week, $700.00, with no box and no "not entered"', after === '$700.00' && !spendInput(e.html(), 'meta_ads') && !/not entered/.test(after), after);

    // The same week with a box that carries no month attribute: the Save works the month out again.
    const f = boot({ leads, spend: { '2026-11': { facebook: 300000 } }, noSpendMo: true });
    await f.open(); await f.tab('weekly'); await f.act('wk-prev'); await f.act('wk-prev');
    f.typeSpend('meta_ads', '3100');
    await f.act('spend-save', { 'data-lsf-src': 'meta_ads' });
    ok('without the box\'s month attribute the Save still writes the missing month, December 2026', JSON.stringify(f.calls.spendSaves) === '[["2026-12","facebook",310000]]', JSON.stringify(f.calls.spendSaves));
    ok('and its toast names December 2026', f.toasts.some((t) => t[0] === 'Saved December 2026 spend'), JSON.stringify(f.toasts));
  }

  section('10. a refused spend save');
  {
    const invoices = [{ leadId: 'n1', pays: [{ at: utc(2026, 12, 14, 5, 45), amount: 500 }] }];
    const e = boot({ leads: ND.map((l) => Object.assign({ firstName: 'Test', lastName: 'Lead' }, l)), invoices, spend: {}, saveSpendOk: false });
    await e.open(); await e.tab('weekly');
    await e.typeIn({ 'data-lsf-spendinp': 'nextdoor', 'data-lsf-spendmo': '2026-12' }, '900');
    e.typeSpend('nextdoor', '900');
    await e.act('spend-save', { 'data-lsf-src': 'nextdoor' });
    ok('control: the save was tried', JSON.stringify(e.calls.spendSaves) === '[["2026-12","nextdoor",90000]]', JSON.stringify(e.calls.spendSaves));
    ok('an error toast, and no "Saved" toast', e.toasts.some((t) => t[1] === 'error') && !e.toasts.some((t) => /^Saved /.test(t[0])), JSON.stringify(e.toasts));
    ok('the box is still there', !!spendInput(e.html(), 'nextdoor'), (rowCells(e.html(), 'Nextdoor') || {}).spend);
    await e.act('wk-prev'); await e.act('wk-next');
    ok('and after a redraw it still holds the typed 900', /value="900"/.test(spendInput(e.html(), 'nextdoor')), spendInput(e.html(), 'nextdoor') || (rowCells(e.html(), 'Nextdoor') || {}).spend);
    await e.tab('report');
    const row = reportRow(e.html(), 'Nextdoor');
    ok('and the Report tab shows no Nextdoor ad spend either (the refused figure was never stored)', /data-label="Ad spend">—</.test(row), row || e.html().slice(0, 400));
  }

  section('11. right after a Save the box is gone');
  {
    // December already holds Facebook $3,100; Nextdoor has none. A Facebook lead too, the same morning.
    const leads = ND.concat([{ id: 'f1', createdAt: utc(2026, 12, 14, 5, 40), confirmedSource: 'meta_ads' }]);
    const e = boot({ leads, spend: { '2026-12': { facebook: 310000 } } });
    await e.open(); await e.tab('weekly');
    ok('control: the Nextdoor box asks for December 2026', /data-lsf-spendmo="2026-12"/.test(spendInput(e.html(), 'nextdoor')), (rowCells(e.html(), 'Nextdoor') || {}).spend);
    ok('control: the Facebook row shows $100.00 (one day of $3,100) with no box', (rowCells(e.html(), FB) || {}).spend === '$100.00' && !spendInput(e.html(), 'meta_ads'), (rowCells(e.html(), FB) || {}).spend);
    e.typeSpend('nextdoor', '900');
    await e.act('spend-save', { 'data-lsf-src': 'nextdoor' });
    ok('control: saved', JSON.stringify(e.calls.spendSaves) === '[["2026-12","nextdoor",90000]]', JSON.stringify(e.calls.spendSaves));
    const sp = (rowCells(e.html(), 'Nextdoor') || {}).spend || '';
    ok('with no other action, the box is gone and the row shows a dollar figure', !spendInput(e.html(), 'nextdoor') && /^\$\d/.test(sp) && !/Not connected/.test(sp), sp);
    const fb = (rowCells(e.html(), FB) || {}).spend || '';
    ok('the Save keeps December\'s other spend: Facebook still shows $100.00, with no box to type over it', fb === '$100.00' && !spendInput(e.html(), 'meta_ads'), fb);

    // Facebook / Instagram is saved under the spend key "facebook", not its source key "meta_ads".
    const m = boot({ leads: leads.slice(1), spend: {} });
    await m.open(); await m.tab('weekly');
    ok('control: the Facebook box asks for December 2026', /data-lsf-spendmo="2026-12"/.test(spendInput(m.html(), 'meta_ads')), (rowCells(m.html(), FB) || {}).spend);
    m.typeSpend('meta_ads', '3100');
    await m.act('spend-save', { 'data-lsf-src': 'meta_ads' });
    ok('control: saved under "facebook"', JSON.stringify(m.calls.spendSaves) === '[["2026-12","facebook",310000]]', JSON.stringify(m.calls.spendSaves));
    const mf = (rowCells(m.html(), FB) || {}).spend || '';
    ok('right after a Facebook Save the box is gone and the row shows $100.00', mf === '$100.00' && !spendInput(m.html(), 'meta_ads'), mf);
  }

  section('12. Save on an empty, zero or negative box');
  for (const v of ['', '0', '-5']) {
    const e = boot({ leads: ND, spend: {} });
    await e.open(); await e.tab('weekly');
    e.typeSpend('nextdoor', v);
    await e.act('spend-save', { 'data-lsf-src': 'nextdoor' });
    ok('"' + v + '": nothing is saved and the owner is asked for dollars', e.calls.spendSaves.length === 0 && e.toasts.some((t) => t[1] === 'info' && /in dollars first/.test(t[0])), JSON.stringify([e.calls.spendSaves, e.toasts]));
  }

  section('13. dollars with cents');
  {
    const e = boot({ leads: ND, spend: {} });
    await e.open(); await e.tab('weekly');
    e.typeSpend('nextdoor', '19.99');
    await e.act('spend-save', { 'data-lsf-src': 'nextdoor' });
    ok('19.99 saves 1999 cents, not 1998', JSON.stringify(e.calls.spendSaves) === '[["2026-12","nextdoor",1999]]', JSON.stringify(e.calls.spendSaves));
  }

  section('14. the Report tab after a Weekly Save');
  {
    // December already holds Facebook $3,100; both sources have a paid invoice.
    const leads = [{ id: 'n1', createdAt: utc(2026, 12, 14, 5, 30), confirmedSource: 'nextdoor' }, { id: 'f1', createdAt: utc(2026, 12, 14, 5, 40), confirmedSource: 'meta_ads' }]
      .map((l) => Object.assign({ firstName: 'Test', lastName: 'Lead' }, l));
    const invoices = [{ leadId: 'n1', pays: [{ at: utc(2026, 12, 14, 5, 45), amount: 500 }] }, { leadId: 'f1', pays: [{ at: utc(2026, 12, 14, 5, 50), amount: 500 }] }];
    const e = boot({ leads, invoices, spend: { '2026-12': { facebook: 310000 } } });
    await e.open(); await e.tab('report');
    const row = (label) => reportRow(e.html(), label || 'Nextdoor');
    ok('control: before the Save the Report has a Nextdoor row with no ad spend', /data-label="Ad spend">—</.test(row()), row() || e.html().slice(0, 400));
    ok('control: and Facebook / Instagram ad spend $3,100.00', /data-label="Ad spend">\$3,100\.00</.test(row(FB)), row(FB));
    await e.tab('weekly');
    e.typeSpend('nextdoor', '900');
    await e.act('spend-save', { 'data-lsf-src': 'nextdoor' });
    await e.tab('report');
    ok('after it, the Nextdoor ad spend is $900.00', /data-label="Ad spend">\$900\.00</.test(row()), row());
    ok('and Facebook / Instagram keeps its $3,100.00 (the Save adds to the month, never replaces it)', /data-label="Ad spend">\$3,100\.00</.test(row(FB)), row(FB));

    // A Facebook / Instagram Save lands under its spend key "facebook" in the Report's copy too.
    const m = boot({ leads: leads.slice(1), invoices: invoices.slice(1), spend: {} });
    await m.open(); await m.tab('report');
    ok('control: before a Facebook Save the Report shows no Facebook ad spend', /data-label="Ad spend">—</.test(reportRow(m.html(), FB)), reportRow(m.html(), FB) || m.html().slice(0, 400));
    await m.tab('weekly');
    m.typeSpend('meta_ads', '3100');
    await m.act('spend-save', { 'data-lsf-src': 'meta_ads' });
    await m.tab('report');
    ok('after it, the Report shows Facebook / Instagram ad spend $3,100.00', /data-label="Ad spend">\$3,100\.00</.test(reportRow(m.html(), FB)), reportRow(m.html(), FB));
  }

  section('15. reopening the modal reads the Weekly spend again');
  {
    const spend = {};
    const e = boot({ leads: ND, spend });
    await e.open(); await e.tab('weekly');
    ok('control: first open, Nextdoor asks for the December total', /Not connected/.test((rowCells(e.html(), 'Nextdoor') || {}).spend || '') && e.calls.monthlySpendLoads === 1, (rowCells(e.html(), 'Nextdoor') || {}).spend);
    await e.act('close');
    ok('control: the modal is closed', e.html() === '');
    spend['2026-12'] = { nextdoor: 90000 };              // entered elsewhere on the dashboard meanwhile
    await e.open(); await e.tab('weekly');
    const sp = (rowCells(e.html(), 'Nextdoor') || {}).spend || '';
    ok('the reopened Weekly tab reads spend again', e.calls.monthlySpendLoads === 2, String(e.calls.monthlySpendLoads));
    ok('and shows the new figure, with no "Not connected" box to type over it', /^\$\d/.test(sp) && !spendInput(e.html(), 'nextdoor'), sp);
  }

  section('16. Angi / HomeAdvisor (one source, two spend lines)');
  {
    const e = boot({ leads: [{ id: 'a1', createdAt: utc(2026, 12, 14, 5, 30), confirmedSource: 'angi_homeadvisor' }], spend: {} });
    await e.open(); await e.tab('weekly');
    ok('control: the Angi / HomeAdvisor box asks for December 2026', /data-lsf-spendmo="2026-12"/.test(spendInput(e.html(), 'angi_homeadvisor')), (rowCells(e.html(), 'Angi / HomeAdvisor') || {}).spend);
    e.typeSpend('angi_homeadvisor', '600');
    await e.act('spend-save', { 'data-lsf-src': 'angi_homeadvisor' });
    ok('the Save writes one plain key, "angi" (the first spend line), never a list or "homeadvisor"', JSON.stringify(e.calls.spendSaves) === '[["2026-12","angi",60000]]', JSON.stringify(e.calls.spendSaves));
    ok('and says it saved', e.toasts.some((t) => t[0] === 'Saved December 2026 spend'), JSON.stringify(e.toasts));
  }

  T.done();
})().catch((err) => { console.log('  ✗ threw: ' + (err && err.stack)); process.exitCode = 1; });
