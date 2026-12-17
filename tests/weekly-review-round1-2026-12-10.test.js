/**
 * tests/weekly-review-round1-2026-12-10.test.js — fixes from the first review
 * round on the Weekly tab math (docs/pro/js/weekly-logic.js, the REAL file, and
 * its byte-identical server copy functions/weekly-logic.js).
 *
 * Pins, by behaviour (no source-text pins):
 *   a. the bookings a week counts do not depend on what else was read: a
 *      booking older than the week's look-back (bookingsFromMs) is ignored, one
 *      inside it counts, so the tab (which may have read further back) and the
 *      Monday digest (which reads from bookingsFromMs) agree; a door-knock
 *      prospect booked the week before it was promoted counts as booked;
 *   b. "spend with zero leads" never says "no leads" while the week has leads
 *      not confirmed yet: it says "no confirmed leads" and how many are waiting;
 *   c. a second job added for a customer in the same week the customer came in
 *      is not a second new lead (a repeat job in a later week still is);
 *   d. test gaps the review found: a spend row with exactly one lead raises no
 *      zero-lead alert; the All sources spend is blank when one source is
 *      complete and another is missing a month; a live booking wins over a
 *      cancelled one in either order; the cost-per-booked alert fires only
 *      above the limit, not at it; an imported customer with no date is not
 *      counted as undated;
 *   e. the Review tab (the REAL docs/pro/js/lead-source-fixer.js in a vm): the
 *      referrer box names Door knock and Referral as the buttons do; Undo of an
 *      answer with a referrer clears the referrer too (the rules refuse a
 *      referrer with no Door knock / Referral answer); a name typed before
 *      tapping another source is not saved and the owner is told.
 *
 * Synthetic data only (public repo). Zero deps.
 * Run: node tests/weekly-review-round1-2026-12-10.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const W = require(path.join(K.ROOT, 'docs/pro/js/weekly-logic.js'));

const T = K.suite('WEEKLY: review round 1 fixes (2026-12-10)');
const { ok, section } = T;
const TZ = 'America/New_York';
const ms = (iso) => Date.parse(iso);
const KEYS = ['google_lsa', 'meta_ads', 'referral', 'door_knock', 'thumbtack_paid'];
const isKey = (k) => KEYS.indexOf(k) >= 0;
const spendKeyOf = (k) => ({ google_lsa: 'google_lsa', meta_ads: 'facebook', thumbtack_paid: 'thumbtack' })[k] || null;
const rowOf = (rep, k) => rep.rows.filter((r) => r.source === k)[0] || null;
const LATER = ms('2027-01-20T12:00:00Z');

section('a. the bookings a week counts do not depend on how far back they were read');
{
  ok('control: bookingsFromMs is exported', typeof W.bookingsFromMs === 'function');
  const from = typeof W.bookingsFromMs === 'function' ? W.bookingsFromMs('2026-12-07', TZ) : NaN;
  ok('the look-back starts at a Monday midnight in the company zone, weeks before the week\'s Monday', isFinite(from) && from <= ms('2026-11-30T05:00:00Z')
    && from === W.weekBounds(W.dayOf(from, TZ), TZ).startMs, String(from));
  ok('the same Monday from any day of that week', typeof W.bookingsFromMs === 'function' && W.bookingsFromMs('2026-12-13', TZ) === from);
  // P1: a door-knock prospect created Nov 25, booked for Thu Dec 3, promoted Wed Dec 9 (a new lead of the week of Dec 7).
  const leads = [
    { id: 'P1', confirmedSource: 'door_knock', createdAt: ms('2026-11-25T15:00:00Z'), promotedAt: ms('2026-12-09T15:00:00Z') },
    { id: 'Y1', confirmedSource: 'google_lsa', createdAt: ms('2026-12-08T15:00:00Z') },
  ];
  const near = { id: 'b1', leadId: 'P1', status: 'booked', startTime: new Date(ms('2026-12-03T15:00:00Z')) };
  const y1 = { id: 'b2', leadId: 'Y1', status: 'booked', startTime: { seconds: ms('2026-12-10T15:00:00Z') / 1000 } };
  const ancient = { id: 'b0', leadId: 'Y1', status: 'booked', startTime: new Date(from - 1) };
  const ancientCancel = { id: 'b3', leadId: 'P1', status: 'cancelled', startTime: new Date(from - 1) };
  const rep = (appointments) => W.weekReport({ leads, appointments, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey, nowMs: LATER });
  const a = rep([near, y1]);
  ok('a prospect booked the week before it was promoted counts as booked', rowOf(a, 'door_knock') && rowOf(a, 'door_knock').booked === 1, JSON.stringify(a.rows));
  const fewer = rep([near, y1]), more = rep([ancient, ancientCancel, near, y1]);
  ok('a booking read from further back than the look-back changes nothing', JSON.stringify(fewer) === JSON.stringify(more), JSON.stringify([fewer.total, more.total]));
  const onlyOld = rep([ancient]);
  ok('a booking older than the look-back alone does not make a lead booked', rowOf(onlyOld, 'google_lsa').booked === 0, JSON.stringify(onlyOld.rows));
  const atEdge = rep([{ id: 'e', leadId: 'Y1', status: 'booked', startTime: new Date(from) }]);
  ok('a booking starting exactly at the look-back counts', rowOf(atEdge, 'google_lsa').booked === 1);
}

section('b. the zero-lead alert while leads are not confirmed yet');
{
  // Google LSA $310 in December = $10 a day, $70 for the week. Three new leads came in, none confirmed yet.
  const leads = [1, 2, 3].map((i) => ({ id: 'u' + i, source: 'Google LSA', createdAt: ms('2026-12-' + String(7 + i).padStart(2, '0') + 'T15:00:00Z') }));
  const o = { leads, spendMonths: { '2026-12': { google_lsa: 31000 } }, spendKeyOf, sourceKeys: KEYS, isSourceKey: isKey, tz: TZ, weekStart: '2026-12-07', nowMs: LATER };
  const r = W.weekReport(o);
  const a = W.alerts({ report: r, priorCounts: [], thresholds: { zeroLeadSpend: true }, labelOf: (k) => ({ google_lsa: 'Google LSA' })[k] });
  const msg = (a[0] && a[0].message) || '';
  ok('control: one zero-lead alert for Google LSA', a.length === 1 && a[0].type === 'zeroLeadSpend' && a[0].source === 'google_lsa', JSON.stringify(a));
  ok('it never says "no leads" while 3 leads that week are not confirmed yet', !/no leads that week/.test(msg), msg);
  ok('it says "no confirmed leads" and how many are not confirmed yet', /no confirmed leads/.test(msg) && /3 leads not confirmed yet/.test(msg), msg);
  ok('and carries that count for the screen', a[0] && a[0].unconfirmedLeads === 3, JSON.stringify(a[0]));
  const none = W.weekReport(Object.assign({}, o, { leads: [] }));
  const b = W.alerts({ report: none, priorCounts: [], thresholds: { zeroLeadSpend: true }, labelOf: (k) => ({ google_lsa: 'Google LSA' })[k] });
  ok('negative control: with no leads at all it still says plainly "no leads that week"', b.length === 1 && b[0].message === 'Google LSA: $70 spent, no leads that week.', JSON.stringify(b));
}

section('c. a second job for a brand-new customer in the same week is not a second lead');
{
  const leads = [{ id: 'N', confirmedSource: 'google_lsa', createdAt: ms('2026-12-08T15:00:00Z') }];
  const jobsByLead = { N: [{ id: 'g', origin: 'add_job', createdAt: ms('2026-12-09T15:00:00Z') }, { id: 'h', origin: 'add_job', createdAt: ms('2026-12-16T15:00:00Z') }] };
  const o = { leads, jobsByLead, appointments: [{ leadId: 'N', status: 'booked' }], tz: TZ, isSourceKey: isKey, nowMs: LATER };
  const wk = W.weekReport(Object.assign({ weekStart: '2026-12-07' }, o));
  ok('the week the customer came in: 1 lead, 1 booked', rowOf(wk, 'google_lsa') && rowOf(wk, 'google_lsa').leads === 1 && rowOf(wk, 'google_lsa').booked === 1, JSON.stringify(wk.rows));
  const next = W.weekReport(Object.assign({ weekStart: '2026-12-14' }, o));
  ok('negative control: a job added in a later week is still a repeat lead', rowOf(next, 'google_lsa') && rowOf(next, 'google_lsa').leads === 1 && rowOf(next, 'google_lsa').repeat === 1, JSON.stringify(next.rows));
  ok('and the prior-weeks count agrees', JSON.stringify(W.priorLeadCounts(o, '2026-12-21')) === '[0,0,1,1]', JSON.stringify(W.priorLeadCounts(o, '2026-12-21')));
}

section('d. test gaps from the review');
{
  const one = { rows: [{ source: 'google_lsa', leads: 1, booked: 0, spendCents: 70000, costPerBookedCents: null }], total: { leads: 1 } };
  ok('a source with spend and exactly one lead raises no zero-lead alert', W.alerts({ report: one, priorCounts: [], thresholds: { zeroLeadSpend: true } }).length === 0);

  // Google LSA entered for November and December, Thumbtack for November only: the week of Nov 30 runs into December.
  const leads = [{ id: 'y', confirmedSource: 'google_lsa', createdAt: ms('2026-12-01T15:00:00Z') }, { id: 't', confirmedSource: 'thumbtack_paid', createdAt: ms('2026-12-01T16:00:00Z') }];
  const r = W.weekReport({ leads, spendMonths: { '2026-11': { google_lsa: 30000, thumbtack: 30000 }, '2026-12': { google_lsa: 31000 } }, spendKeyOf, sourceKeys: KEYS, isSourceKey: isKey, tz: TZ, weekStart: '2026-11-30', nowMs: LATER });
  ok('control: Google LSA is complete ($10 + 6 x $10 = $70)', rowOf(r, 'google_lsa').spendCents === 7000, JSON.stringify(rowOf(r, 'google_lsa')));
  ok('the All sources spend and per-lead are blank, and December is named as missing', r.total.spendCents === null && r.total.costPerLeadCents === null
    && JSON.stringify(r.total.spendMissingMonths) === '["2026-12"]', JSON.stringify(r.total));

  const lead = [{ id: 'a', confirmedSource: 'google_lsa', createdAt: ms('2026-12-08T15:00:00Z') }];
  const bk = (appts) => W.weekReport({ leads: lead, appointments: appts, tz: TZ, weekStart: '2026-12-07', isSourceKey: isKey, nowMs: LATER }).total.booked;
  ok('a live booking wins over a cancelled one, live first', bk([{ leadId: 'a', status: 'booked' }, { leadId: 'a', status: 'cancelled' }]) === 1);
  ok('and cancelled first', bk([{ leadId: 'a', status: 'cancelled' }, { leadId: 'a', status: 'rescheduled' }]) === 1);
  ok('negative control: only cancelled bookings = not booked', bk([{ leadId: 'a', status: 'cancelled' }]) === 0);

  const at = (c) => ({ rows: [{ source: 'google_lsa', leads: 2, booked: 1, spendCents: c, costPerBookedCents: c }], total: { leads: 2 } });
  ok('cost per booked exactly at the limit: no alert', W.alerts({ report: at(10000), priorCounts: [], thresholds: { costPerBookedMaxCents: 10000 } }).length === 0);
  ok('one cent over the limit: an alert', W.alerts({ report: at(10001), priorCounts: [], thresholds: { costPerBookedMaxCents: 10000 } }).length === 1);

  const imp = W.weekReport({ leads: [{ id: 'i', importedAt: ms('2026-12-08T15:00:00Z'), meter: 'import' }, { id: 'j', meter: 'import' }, { id: 'k' }], tz: TZ, weekStart: '2026-12-07', nowMs: LATER });
  ok('an imported customer with no date is not counted as undated (a lead with none is)', imp.undated === 1, JSON.stringify(imp));
}

section('e. the Review tab: the referrer name');
(async () => {
  const tick = () => new Promise((r) => setImmediate(r));
  const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };
  const handlers = {}, writes = [], toasts = [];
  let overlay = null;
  const body = { appendChild(n) { overlay = n; }, removeChild(n) { if (overlay === n) overlay = null; } };
  const btn = { id: 'leadSourceFixerBtn', hidden: true, getAttribute() { return null; } };
  btn.closest = () => btn;
  const document = {
    readyState: 'complete', body,
    getElementById: (id) => (id === 'leadSourceFixerBtn' ? btn : null),
    createElement() { const n = { className: '', innerHTML: '', scrollTop: 0, setAttribute() {} }; n.remove = () => body.removeChild(n); return n; },
    addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
  };
  const leads = [{ id: 'L1', firstName: 'Test', lastName: 'Payer', source: 'Web' }];
  const ctx = K.loadInVm(['docs/pro/js/lead-source-fixer.js'], {
    document, _leads: leads, _userClaims: {}, _user: { uid: 'u1' },
    NBDFlags: { enabled: (n) => n === 'leadSourceFixer', load: () => Promise.resolve() },
    NBDRevenue: { paymentsOf: (inv) => inv.pays, status: () => 'ok', loadInvoices: async () => [{ leadId: 'L1', pays: [{ at: Date.UTC(2026, 10, 2), amount: 500 }] }] },
    NBDNumbersData: { loadSpend: async () => ({ months: {} }) },
    addEventListener() {}, showToast: (m, t) => toasts.push([m, t]),
    db: {}, doc: (db, c, id) => ({ c, id }), serverTimestamp: () => 'TS',
    updateDoc: async (ref, patch) => { writes.push({ ref, patch }); },
    setTimeout: () => 0, setInterval: () => 0,
  });
  const fire = (type, ev) => (handlers[type] || []).forEach((fn) => fn(ev));
  const target = (attrs, extra) => { const t = Object.assign({ id: '', getAttribute: (n) => (attrs[n] === undefined ? null : attrs[n]) }, extra || {}); t.closest = () => t; return t; };
  const typeRef = (v) => fire('input', { target: target({ 'data-lsf-referrer': '1' }, { value: v }) });
  const pick = async (k) => { fire('click', { target: target({ 'data-lsf-pick': k }), preventDefault() {} }); await settle(); };
  const label = () => { const d = K.parseTags('<div>' + (overlay ? overlay.innerHTML : '') + '</div>'); const l = d.$$('label').filter((x) => x.$('input[data-lsf-referrer]'))[0]; return l ? l.text : ''; };
  ctx.NBDLeadSourceFixer.open(); await settle();
  ok('the referrer box names the sources it is kept for as the buttons do', label().trim() === 'Referred by (Door knock and Referral only, optional)', label());
  typeRef('  Jane   Test ');
  await pick('referral');
  ok('Referral with a name saves the tidy name, with no message', writes.length === 1 && writes[0].patch.confirmedSourceReferrer === 'Jane Test' && toasts.length === 0, JSON.stringify([writes, toasts]));
  fire('click', { target: target({ 'data-lsf-act': 'undo' }), preventDefault() {} }); await settle();
  ok('Undo clears the referrer too (the rules refuse a referrer left without Door knock or Referral)', writes.length === 2 && writes[1].patch.confirmedSource === null && writes[1].patch.confirmedSourceReferrer === null, JSON.stringify(writes[1]));
  typeRef('Neighbor Test');
  await pick('nextdoor');
  ok('a name typed and then another source tapped: the answer saves without it', writes.length === 3 && writes[2].patch.confirmedSource === 'nextdoor' && !('confirmedSourceReferrer' in writes[2].patch), JSON.stringify(writes[2]));
  ok('and the owner is told the name was not kept', toasts.length === 1 && toasts[0][0] === 'Saved without the referrer name: it is kept only for Door knock and Referral.', JSON.stringify(toasts));
  T.done();
})().catch((err) => { console.log('  ✗ threw: ' + (err && err.stack)); process.exitCode = 1; });
