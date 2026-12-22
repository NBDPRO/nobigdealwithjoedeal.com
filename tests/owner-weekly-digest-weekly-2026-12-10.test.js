/**
 * tests/owner-weekly-digest-weekly-2026-12-10.test.js — the new-lead section of
 * the Monday owner digest (functions/owner-weekly-digest-logic.js and
 * owner-weekly-digest.js), after the 2026-12-10 review.
 *
 * Pins, by behaviour (no source-text pins):
 *   a. no owner-only figure reaches agent_inbox: the digest is built from a
 *      company with ad spend and alert limits saved, and the filed inbox item
 *      and bell carry no spend, cost per lead, cost per booked, limit or alert
 *      text; the owner-only docs are not even read;
 *   b. the Weekly tab (the REAL lead-source-fixer.js + weekly-logic.js in a vm)
 *      and the digest (runDigest with a fake Firestore) give the same new leads
 *      and booked, per source and in total, for the same week of one fixture
 *      (company zone from companyProfile.timeZone, owner bookings only, repeat
 *      jobs, imports, prospects, promoted prospects);
 *   c. a confirmedSource of __proto__ / constructor / toString pollutes nothing
 *      and counts as not confirmed; only real source keys are sources;
 *   d. the 2000-character cap trims the lead section first, never the parts
 *      that were there before it;
 *   e. a throw in the weekly math still files the rest of the digest, says so,
 *      and is logged.
 *   g. review round 1: a door-knock prospect booked before the week it was
 *      promoted is booked in both the digest and the tab, however the tab was
 *      navigated; a failed bookings read or jobs read is said in the lead
 *      section, never a silent drop or a silently low count; at most 8 source
 *      lines; the bell names the new leads.
 *
 * Synthetic data only (public repo). Zero deps.
 * Run: node tests/owner-weekly-digest-weekly-2026-12-10.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const K = require('./lib/src-kit');

const T = K.suite('OWNER WEEKLY DIGEST: new-lead section (2026-12-10)');
const { ok, section } = T;
const ROOT = K.ROOT;

const WARNS = [];
const origLoad = Module._load;
Module._load = function (request) {
  if (request === './integrations/heartbeat') return { onSchedule: (_o, fn) => fn };
  if (request === 'firebase-functions/v2') return { logger: { info() {}, warn(...a) { WARNS.push(a); } } };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => null, FieldValue: { serverTimestamp: () => 'TS' }, FieldPath: { documentId: () => '__id__' } };
  return origLoad.apply(this, arguments);
};
const D = require(path.join(ROOT, 'functions/owner-weekly-digest-logic.js'));
const RUN = require(path.join(ROOT, 'functions/owner-weekly-digest.js'));
const WL = require(path.join(ROOT, 'functions/weekly-logic.js'));
const FIXER = require(path.join(ROOT, 'docs/pro/js/lead-source-fixer.js'));

const utc = (y, m, d, h, mi) => Date.UTC(y, m - 1, d, h || 0, mi || 0);

// ── a fake Firestore (admin SDK shape) that records every doc read ──────────
function fakeDb(docs) {
  const store = Object.assign({}, docs);
  const reads = [], writes = [];
  const val = (v) => (v instanceof Date ? v.getTime() : v);
  const rowsOf = (coll) => Object.keys(store).filter((k) => k.startsWith(coll + '/') && k.split('/').length === 2).map((k) => ({ id: k.split('/')[1], data: store[k] }));
  const groupRows = (coll) => Object.keys(store).filter((k) => { const p = k.split('/'); return p.length === 4 && p[2] === coll; })
    .map((k) => { const p = k.split('/'); return { id: p[3], data: store[k], ref: { parent: { parent: { id: p[1] } } } }; });
  const mkQuery = (coll, rows, lim) => ({
    where: (f, op, v) => {
      reads.push(coll + '?' + f + op + (v instanceof Date ? 'date' : v));
      const test = op === '==' ? (x) => x === v : op === '>=' ? (x) => x != null && val(x) >= val(v) : () => { throw new Error('op ' + op); };
      return mkQuery(coll, rows.filter((r) => test(r.data[f])), lim);
    },
    limit: (n) => mkQuery(coll, rows, n),
    orderBy: () => mkQuery(coll, rows.slice().sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)), lim),
    startAfter: (d) => mkQuery(coll, rows.filter((r) => r.id > d.id), lim),
    get: async () => {
      const page = lim ? rows.slice(0, lim) : rows;
      return { docs: page.map((r) => ({ id: r.id, data: () => r.data, ref: r.ref || { parent: { parent: null } } })), get empty() { return page.length === 0; }, size: page.length };
    },
  });
  return {
    store, reads, writes,
    collection: (c) => mkQuery(c, rowsOf(c)),
    collectionGroup: (c) => mkQuery(c, groupRows(c)),
    doc: (p) => ({
      get: async () => { reads.push(p); return { exists: p in store, data: () => store[p] }; },
      create: async (d) => { if (p in store) { const e = new Error('already exists'); e.code = 6; throw e; } store[p] = d; writes.push(p); },
      set: async (d) => { store[p] = d; writes.push(p); },
    }),
  };
}

// ── one fixture: the week of Mon 2026-12-07 .. Sun 2026-12-13 in Chicago ────
// The digest runs Mon 2026-12-14 13:30 UTC (07:30 in Chicago). The company zone
// is saved ONLY under companyProfile.timeZone (the newer field).
const NOW = utc(2026, 12, 14, 13, 30);
const TZ = 'America/Chicago';
const OWNER = 'u1';
const LEADS = [
  { id: 'y1', confirmedSource: 'thumbtack_paid', createdAt: utc(2026, 12, 8, 15) },                                  // booked (owner booking)
  { id: 'y2', confirmedSource: 'thumbtack_paid', createdAt: utc(2026, 12, 9, 15) },                                  // only a cancelled booking
  { id: 'y3', confirmedSource: 'thumbtack_paid', createdAt: utc(2026, 12, 10, 15), inspectionDate: utc(2026, 12, 12, 15) }, // no booking doc: inspectionDate
  { id: 'm1', confirmedSource: 'meta_ads', createdAt: utc(2026, 12, 14, 5, 30) },                          // Sun 23:30 Chicago (Mon 00:30 Eastern)
  { id: 'r1', confirmedSource: 'referral', userId: 'rep1', createdAt: utc(2026, 12, 9, 16) },             // booked on the REP's calendar
  { id: 'n1', confirmedSource: 'not_a_source', createdAt: utc(2026, 12, 9, 17) },                          // looks like a key, is not one
  { id: 'n2', createdAt: utc(2026, 12, 11, 17) },                                                          // not confirmed
  { id: 'o1', confirmedSource: 'yelp', createdAt: utc(2026, 12, 11, 18) },                                 // a Yelp answer (Yelp back 2026-12-16): counts as Yelp on both sides
  { id: 'i1', confirmedSource: 'thumbtack_paid', createdAt: utc(2026, 12, 9, 15), importedAt: utc(2026, 12, 9, 15), meter: 'import' },
  { id: 'p1', confirmedSource: 'thumbtack_paid', createdAt: utc(2026, 12, 9, 15), isProspect: true },
  { id: 'd1', confirmedSource: 'thumbtack_paid', createdAt: utc(2026, 12, 9, 15), deleted: true },
  { id: 'k1', confirmedSource: 'door_knock', createdAt: utc(2026, 10, 1, 15), promotedAt: utc(2026, 12, 11, 15) },
  { id: 'g1', confirmedSource: 'google', createdAt: utc(2026, 11, 20, 15) },                               // repeat job added this week
];
const JOBS = { g1: [{ id: 'j2', origin: 'add_job', createdAt: utc(2026, 12, 12, 15), userId: OWNER, companyId: 'co1' }] };
const APPTS = [
  { id: 'a1', leadId: 'y1', userId: OWNER, status: 'booked', startTime: new Date(utc(2026, 12, 10, 15)) },
  { id: 'a2', leadId: 'y2', userId: OWNER, status: 'cancelled', startTime: new Date(utc(2026, 12, 11, 15)) },
  { id: 'a3', leadId: 'r1', userId: 'rep1', status: 'booked', startTime: new Date(utc(2026, 12, 11, 16)) },
];
const SPEND = { '2026-12': { thumbtack: 777700, facebook: 333300, nextdoor: 222200 } };
const LIMITS = { costPerBookedMaxCents: 12345, volumeDropPct: 37, zeroLeadSpend: true };
// what the owner should see for that week (both sides)
const EXPECT = { 'Thumbtack (paid lead)': [3, 2], 'Facebook / Instagram': [1, 0], 'Referral': [1, 0], 'Not confirmed yet': [2, 0], 'Door knock': [1, 0], 'Google': [1, 0], 'Yelp': [1, 0] };
const EXPECT_TOTAL = [10, 2];

function seed(extra) {
  const docs = { 'companies/co1': { ownerId: OWNER }, 'companyProfile/co1': { timeZone: TZ } };
  LEADS.forEach((l) => { docs['leads/' + l.id] = Object.assign({ companyId: 'co1', userId: OWNER }, l); });
  Object.keys(JOBS).forEach((lid) => JOBS[lid].forEach((j) => { docs['leads/' + lid + '/jobs/' + j.id] = j; }));
  APPTS.forEach((a) => { docs['appointments/' + a.id] = a; });
  docs['companies/co1/owner_numbers/lead_spend'] = { months: SPEND };
  docs['companies/co1/owner_numbers/weekly_alerts'] = LIMITS;
  return Object.assign(docs, extra || {});
}

/** { label: [leads, booked] } and the total from the filed digest text. */
function digestCounts(text) {
  const out = {};
  let total = null;
  String(text).split('\n').forEach((line) => {
    let m = /^- (.+): (\d+) leads?, (\d+) booked$/.exec(line);
    if (m) out[m[1]] = [+m[2], +m[3]];
    m = /^New leads (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}): (\d+), (\d+) with an inspection booked\.$/.exec(line);
    if (m) total = { from: m[1], to: m[2], n: [+m[3], +m[4]] };
  });
  return { rows: out, total };
}

// ── the Weekly tab, the real files in a vm ──────────────────────────────────
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }
function bootTab(o) {
  const handlers = {};
  let overlay = null;
  const body = { appendChild(n) { overlay = n; }, removeChild(n) { if (overlay === n) overlay = null; } };
  const btn = { id: 'leadSourceFixerBtn', hidden: true, getAttribute() { return null; } };
  btn.closest = () => btn;
  const document = {
    readyState: 'complete', body,
    getElementById: (id) => (id === 'leadSourceFixerBtn' ? btn : null),
    createElement() { const n = { className: '', innerHTML: '', setAttribute() {}, querySelector: () => null }; n.remove = () => body.removeChild(n); return n; },
    addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
  };
  const win = {
    document, _leads: o.leads, _userClaims: {}, _user: { uid: OWNER }, _companyProfile: { timeZone: TZ },
    NBDFlags: { enabled: (n) => n === 'leadSourceFixer', load: () => Promise.resolve() },
    NBDRevenue: { paymentsOf: () => [], status: () => 'ok', loadInvoices: async () => [] },
    NBDNumbersData: { isOwner: () => true, loadSpend: async () => ({ months: SPEND }), saveSpendMonth: async () => true },
    // Firestore's answer to where('userId','==',uid) + where('startTime','>=',from): the rules let the owner read only their own
    NBDWeeklyData: {
      loadAppointments: async (fromMs) => o.appts.filter((a) => a.userId === OWNER && a.startTime.getTime() >= fromMs).map((a) => Object.assign({}, a)),
      loadWeeklyAlerts: async () => Object.assign({}, LIMITS), saveWeeklyAlerts: async () => true,
    },
    NBDJobs: { forLead: (id) => (o.jobs[id] || []).slice(), loadedAt: () => 1 },
    addEventListener() {}, showToast() {},
    db: {}, doc: () => ({}), updateDoc: async () => {}, serverTimestamp: () => 'TS',
  };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(NOW); }
    static now() { return NOW; }
  }
  const ctx = K.loadInVm(['docs/pro/js/weekly-logic.js', 'docs/pro/js/lead-source-fixer.js'], Object.assign(win, { Date: FakeDate, setTimeout: () => 0, setInterval: () => 0 }));
  const fire = (type, ev) => (handlers[type] || []).forEach((fn) => fn(ev));
  const target = (attrs) => { const t = { id: '', getAttribute: (n) => (attrs[n] === undefined ? null : attrs[n]) }; t.closest = () => t; return t; };
  return {
    html: () => (overlay ? overlay.innerHTML : ''),
    open: async () => { ctx.NBDLeadSourceFixer.open(); await settle(); },
    tab: async (t) => { fire('click', { target: target({ 'data-lsf-tab': t }), preventDefault() {} }); await settle(); },
    act: async (a) => { fire('click', { target: target({ 'data-lsf-act': a }), preventDefault() {} }); await settle(); },
  };
}
function tabCounts(h) {
  const out = {};
  let total = null;
  const re = /<tr class="lsf-row"><td class="lsf-c-name" data-label="Source">([\s\S]*?)<\/td><td data-label="Leads">(\d+)<\/td><td data-label="Booked">([^<]*)<\/td>/g;
  let m;
  while ((m = re.exec(h))) {
    const label = m[1].replace(/<\/?strong>/g, '').replace(/&amp;/g, '&');
    if (label === 'All sources') total = [+m[2], +m[3]];
    else if (+m[2] > 0) out[label] = [+m[2], +m[3]];     // spend-only rows (0 leads) are the tab's own, not counts
  }
  const wk = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}) \(Mon to Sun\)/.exec(h);
  return { rows: out, total, from: wk && wk[1], to: wk && wk[2] };
}
const same = (a, b) => JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]])) === JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]]));

(async () => {
  section('a. no owner-only figure in the inbox item a company_admin can read');
  {
    const db = fakeDb(seed());
    const r = await RUN.runDigest({ db, nowMs: NOW, live: true });
    const inbox = db.store['agent_inbox/ownerdigest_co1_2026-12-14'];
    const bell = db.store['notifications/ownerdigest_co1_2026-12-14'];
    ok('control: the digest was filed', r.filed === 1 && !!inbox, JSON.stringify(r));
    const all = JSON.stringify(inbox || {}) + JSON.stringify(bell || {});
    const text = (inbox && inbox.text) || '';
    ok('the inbox item carries the new leads and booked (figures managers already see)', /New leads 2026-12-07 to 2026-12-13: 10, 2 with an inspection booked\./.test(text), text);
    ok('no dollar figure other than $0 (nothing was collected or is awaiting)', !/\$[1-9]/.test(all), all);
    ['7777', '7,777', '3333', '3,333', '2222', '2,222', '123.45', '12345', '37%', ' 37 '].forEach((n) => ok('no trace of the owner-only number ' + JSON.stringify(n), all.indexOf(n) < 0));
    [/per lead/i, /per booked/i, /over your/i, /limit/i, /no leads that week/i, /Leads down/i, /Lead alerts:\\n/, /ad spend \$/i, /spent/i]
      .forEach((re) => ok('no owner-only wording ' + re, !re.test(all)));
    ok('it points the owner to the Weekly tab for spend and alerts', /Ad spend and lead alerts: open Where customers came from, then Weekly \(owner only\)\./.test(text), text);
    ok('the owner-only docs (lead spend, alert limits) are not read at all', !db.reads.some((p) => /owner_numbers/.test(p)), db.reads.join(' | '));
    ok('negative control: the leads and the owner\'s bookings were read', db.reads.some((p) => /^leads\?/.test(p)) && db.reads.some((p) => /^appointments\?userId==u1/.test(p)), db.reads.join(' | '));
  }

  section('b. the Weekly tab and the digest agree for the same week');
  {
    const db = fakeDb(seed());
    await RUN.runDigest({ db, nowMs: NOW, live: true });
    const server = digestCounts((db.store['agent_inbox/ownerdigest_co1_2026-12-14'] || {}).text);
    const e = bootTab({ leads: LEADS.map((l) => Object.assign({ companyId: 'co1', userId: OWNER }, l)), appts: APPTS, jobs: JOBS });
    await e.open(); await e.tab('weekly'); await e.act('wk-prev');
    const client = tabCounts(e.html());
    ok('control: the tab shows the week of 2026-12-07 to 2026-12-13', client.from === '2026-12-07' && client.to === '2026-12-13', JSON.stringify(client));
    ok('control: the digest reports the same week', server.total && server.total.from === '2026-12-07' && server.total.to === '2026-12-13', JSON.stringify(server.total));
    ok('the tab: the expected leads and booked per source', same(client.rows, EXPECT), JSON.stringify(client.rows));
    ok('the digest: the expected leads and booked per source', same(server.rows, EXPECT), JSON.stringify(server.rows));
    ok('tab and digest: the same rows', same(client.rows, server.rows), JSON.stringify([client.rows, server.rows]));
    ok('tab and digest: the same totals (9 new, 2 booked)', JSON.stringify(client.total) === JSON.stringify(EXPECT_TOTAL) && server.total && JSON.stringify(server.total.n) === JSON.stringify(EXPECT_TOTAL),
      JSON.stringify([client.total, server.total]));
    ok('the digest reads only the owner\'s bookings, from that week\'s Monday in the company zone', db.reads.some((p) => p === 'appointments?userId==u1') && db.reads.some((p) => p === 'appointments?startTime>=date')
      && !db.reads.some((p) => /appointments\?userId==(rep1|co1)$/.test(p)), db.reads.filter((p) => /appointments/.test(p)).join(' | '));
    ok('the digest\'s source names are the tab\'s', D.SOURCES && JSON.stringify(D.SOURCES) === JSON.stringify(FIXER.SOURCES), JSON.stringify(D.SOURCES));
    ok('the digest reads a stored answer exactly as the tab does (no folds left; yelp is Yelp again, 2026-12-16)', JSON.stringify(D.LEGACY_SOURCE) === JSON.stringify(FIXER.LEGACY_SOURCE) && JSON.stringify(D.LEGACY_SOURCE) === '{}' && D.sourceOf('yelp') === 'yelp' && FIXER.sourceOf('yelp') === 'yelp', JSON.stringify([D.LEGACY_SOURCE, FIXER.LEGACY_SOURCE]));
  }

  section('c. prototype keys pollute nothing and are not sources');
  {
    const before = Object.getOwnPropertyNames(Object.prototype).sort().join();
    const bad = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'not_a_source'];
    const leads = bad.map((k, i) => ({ id: 'b' + i, confirmedSource: k, createdAt: utc(2026, 12, 9, 15) }));
    let threw = null, d = null;
    try { d = D.buildDigest({ leads, jobsByLead: {}, invoices: [], estimates: [], deals: [], todayYmd: '2026-12-14', tz: TZ, weekly: { appointments: [{ leadId: '__proto__', status: 'booked' }] } }); } catch (err) { threw = err; }
    ok('the digest builds', !threw && d && d.weekly, threw && threw.stack);
    ok('Object.prototype is untouched', Object.getOwnPropertyNames(Object.prototype).sort().join() === before && ({}).leads === undefined && Object.leads === undefined && Function.prototype.leads === undefined);
    const rows = d && d.weekly ? d.weekly.report.rows : [];
    ok('all five count, as not confirmed', rows.length === 1 && rows[0].source === 'unconfirmed' && rows[0].leads === 5, JSON.stringify(rows));
    // the shared math itself, even when a caller lets any key through
    let rep = null;
    try { rep = WL.weekReport({ leads, appointments: [{ leadId: '__proto__', status: 'booked' }], isSourceKey: () => true, tz: TZ, weekStart: '2026-12-07', nowMs: NOW }); } catch (err) { threw = err; }
    ok('weekly-logic with a permissive key test: no throw, no pollution', rep && Object.getOwnPropertyNames(Object.prototype).sort().join() === before && ({}).leads === undefined, threw && threw.stack);
    ok('and each odd key is its own row with its lead', rep && bad.every((k) => rep.rows.some((r) => r.source === k && r.leads === 1)) && rep.total.leads === 5, rep && JSON.stringify(rep.rows.map((r) => [r.source, r.leads])));
    ok('negative control: a real key is a source', (D.buildDigest({ leads: [{ id: 'z', confirmedSource: 'nextdoor', createdAt: utc(2026, 12, 9, 15) }], todayYmd: '2026-12-14', tz: TZ, weekly: { appointments: [] } }).weekly.report.rows[0] || {}).source === 'nextdoor');
  }

  section('d. the cap trims the lead section first');
  {
    const name = (i) => 'Customer' + String(i).padStart(2, '0') + ' ' + 'Q'.repeat(30);
    const base = {
      todayYmd: '2026-12-14', tz: TZ, invoices: [], estimates: [], deals: [], callItems: null,
      leads: Array.from({ length: 8 }, (_, i) => ({ id: 'j' + i, firstName: name(i), stage: 'new', scheduledDate: '2026-12-15' })),
    };
    const many = FIXER.SOURCE_KEYS.map((k, i) => ({ id: 's' + i, confirmedSource: k, createdAt: utc(2026, 12, 9, 15) }));
    const without = D.render(D.buildDigest(base)).text;
    ok('control: without the lead section the digest fits', without.length <= 2000 && !/cut off/.test(without), String(without.length));
    const pad = 'P'.repeat(1550 - without.length);
    const tight = Object.assign({}, base, { leads: base.leads.concat(many), callItems: [{ who: pad, kind: 'normal' }] });
    const old = D.render(D.buildDigest(Object.assign({}, tight, { weekly: null }))).text;
    const t = D.render(D.buildDigest(Object.assign({}, tight, { weekly: { appointments: [] } }))).text;
    ok('control: the older sections alone fit', old.length <= 2000 && !/cut off/.test(old), String(old.length));
    ok('with the lead section it still fits and is not cut off', t.length <= 2000 && !/cut off/.test(t), String(t.length));
    ok('every line of the older sections is still there', old.split('\n').filter(Boolean).every((l) => t.indexOf(l) >= 0), t);
    ok('the lead section was trimmed, and says where the rest is', /more sources in Weekly/.test(t) || /New leads left out to fit/.test(t), t.slice(1500));
    const roomy = D.render(D.buildDigest(Object.assign({}, base, { leads: base.leads.concat(many.slice(0, 3)), weekly: { appointments: [] } }))).text;
    ok('negative control: with room, the lead section is whole', /New leads 2026-12-07 to 2026-12-13: 3,/.test(roomy) && !/more sources in Weekly|left out to fit/.test(roomy), roomy);
  }

  section('e. a throw in the weekly math loses only the lead section');
  {
    const real = WL.weekReport;
    WL.weekReport = () => { throw new Error('boom in weekly'); };
    let d = null, threw = null;
    try { d = D.buildDigest({ leads: LEADS, jobsByLead: {}, invoices: [], estimates: [], deals: [], callItems: [], todayYmd: '2026-12-14', tz: TZ, weekly: { appointments: [] } }); } catch (err) { threw = err; }
    ok('the digest still builds', !threw && !!d, threw && threw.message);
    const text = d ? D.render(d).text : '';
    ok('the rest of the digest is there', /Collected 2026-12-07 to 2026-12-13/.test(text) && /Calls to return: none/.test(text) && /Jobs on the calendar/.test(text), text);
    ok('it says the lead numbers could not be worked out', /New-lead numbers could not be worked out this week\./.test(text), text);
    WARNS.length = 0;
    const db = fakeDb(seed());
    const r = await RUN.runDigest({ db, nowMs: NOW, live: true });
    WL.weekReport = real;
    ok('runDigest files it, not a failed company', r.filed === 1 && r.failed === 0, JSON.stringify(r));
    ok('and logs the error with the company', WARNS.some((w) => /weekly section failed/.test(w[0]) && w[1] && w[1].companyId === 'co1' && /boom in weekly/.test(w[1].msg)), JSON.stringify(WARNS));
    const healthy = D.render(D.buildDigest({ leads: LEADS, jobsByLead: {}, todayYmd: '2026-12-14', tz: TZ, weekly: { appointments: [] } })).text;
    ok('negative control: a healthy run says nothing about it', !/could not be worked out/.test(healthy) && /New leads 2026-12-07/.test(healthy), healthy);
  }

  section('g. review round 1: same bookings window, failed reads said, line cap, bell');
  {
    // P1: a door-knock prospect created Nov 25, booked for Thu Dec 3, promoted Wed Dec 9: a new lead of the week of Dec 7.
    const P = { id: 'P1', confirmedSource: 'door_knock', createdAt: utc(2026, 11, 25, 15), promotedAt: utc(2026, 12, 9, 15) };
    const PB = { id: 'pb', leadId: 'P1', userId: OWNER, status: 'booked', startTime: new Date(utc(2026, 12, 3, 15)) };
    const db = fakeDb(seed({ 'leads/P1': Object.assign({ companyId: 'co1', userId: OWNER }, P), 'appointments/pb': PB }));
    await RUN.runDigest({ db, nowMs: NOW, live: true });
    const server = digestCounts((db.store['agent_inbox/ownerdigest_co1_2026-12-14'] || {}).text);
    ok('the digest counts the promoted prospect as booked (its booking is before the week)', JSON.stringify(server.rows['Door knock']) === '[2,1]', JSON.stringify(server.rows));
    const e = bootTab({ leads: LEADS.concat([P]).map((l) => Object.assign({ companyId: 'co1', userId: OWNER }, l)), appts: APPTS.concat([PB]), jobs: JOBS });
    await e.open(); await e.tab('weekly'); await e.act('wk-prev');
    const first = tabCounts(e.html());
    await e.act('wk-prev'); await e.act('wk-prev'); await e.act('wk-next'); await e.act('wk-next');
    const again = tabCounts(e.html());
    ok('control: the tab is back on the week of 2026-12-07', first.from === '2026-12-07' && again.from === '2026-12-07', JSON.stringify([first.from, again.from]));
    ok('the tab gives the same rows before and after going back and forth', same(first.rows, again.rows) && JSON.stringify(first.total) === JSON.stringify(again.total), JSON.stringify([first, again]));
    ok('and the same rows and total as the digest', same(first.rows, server.rows) && JSON.stringify(first.total) === JSON.stringify(server.total && server.total.n), JSON.stringify([first, server]));
  }
  {
    const db = fakeDb(seed());
    const coll = db.collection;
    db.collection = (c) => (c === 'appointments' ? { where: () => ({ where: () => ({ limit: () => ({ get: async () => { throw new Error('index missing'); } }) }) }) } : coll(c));
    const r = await RUN.runDigest({ db, nowMs: NOW, live: true });
    const text = (db.store['agent_inbox/ownerdigest_co1_2026-12-14'] || {}).text || '';
    ok('a failed bookings read still files the digest', r.filed === 1 && /Collected 2026-12-07 to 2026-12-13/.test(text), JSON.stringify(r));
    ok('and never says "0 with an inspection booked" (no lead count line at all)', !/with an inspection booked/.test(text), text);
    ok('it says the new-lead numbers could not be read', /New-lead numbers unavailable this week \(could not read bookings\)\./.test(text), text);
  }
  {
    const db = fakeDb(seed());
    db.collectionGroup = () => ({ where: () => ({ limit: () => ({ get: async () => { throw new Error('jobs down'); } }) }) });
    await RUN.runDigest({ db, nowMs: NOW, live: true });
    const text = (db.store['agent_inbox/ownerdigest_co1_2026-12-14'] || {}).text || '';
    ok('control: with the jobs read failed the lead section is still there', /New leads 2026-12-07 to 2026-12-13: 9,/.test(text), text);
    ok('and it says repeat-customer jobs could not be read, next to the count', /New leads[^\n]*\nRepeat-customer jobs could not be read, so the count may be low\./.test(text), text);
    const ok2 = fakeDb(seed());
    await RUN.runDigest({ db: ok2, nowMs: NOW, live: true });
    ok('negative control: a good jobs read says nothing about it', !/Repeat-customer jobs could not be read/.test((ok2.store['agent_inbox/ownerdigest_co1_2026-12-14'] || {}).text || ''));
  }
  {
    const leads = FIXER.SOURCE_KEYS.slice(0, 11).map((k, i) => ({ id: 'c' + i, confirmedSource: k, createdAt: utc(2026, 12, 9, 15) }));
    const text = D.render(D.buildDigest({ leads, jobsByLead: {}, todayYmd: '2026-12-14', tz: TZ, weekly: { appointments: [] } })).text;
    const lines = text.split('\n').filter((l) => /^- .+: \d+ leads?, \d+ booked$/.test(l));
    ok('11 sources with leads and room to spare: exactly 8 source lines and "+ 3 more sources in Weekly"', lines.length === 8 && /^- \+ 3 more sources in Weekly$/m.test(text), text);
  }
  {
    const db = fakeDb(seed());
    await RUN.runDigest({ db, nowMs: NOW, live: true });
    const bell = db.store['notifications/ownerdigest_co1_2026-12-14'] || {};
    ok('the bell names the new leads the digest now carries', /new leads/i.test(bell.message || ''), bell.message);
  }

  section('f. the four paid sources this PR added to numbers-logic.js PAID_SOURCES (Facebook, Nextdoor, Google LSA, Direct Mail)');
  {
    // Readers: isPaidSource -> missingLeadCost -> weeklyReview gaps.paidNoCost (the Sunday review's
    // "Paid-source leads with no cost" list), and week-review.js renderSpend (the default spend rows).
    const N = require(path.join(ROOT, 'docs/pro/js/numbers-logic.js'));
    const flat = [].concat.apply([], Object.keys(FIXER.SPEND_KEY).map((k) => [].concat(FIXER.SPEND_KEY[k])));
    ok('the Sunday review offers a spend box for every spend key the Weekly tab reads', flat.every((k) => N.PAID_SOURCES.some((s) => N.spendKey(s) === k)),
      JSON.stringify([flat, N.PAID_SOURCES.map(N.spendKey)]));
    const now = utc(2026, 12, 14, 12);
    const leads = ['Facebook', 'Nextdoor', 'Google LSA', 'Direct Mail', 'Referral'].map((s, i) => ({ id: 'f' + i, source: s, stage: 'new', createdAt: utc(2026, 12, 9, 15) }));
    const gaps = (spend) => N.weeklyReview({ leads, nowMs: now, spend }).gaps.paidNoCost.map((l) => l.source).sort().join();
    ok('visible change: with no spend entered for them, the four are now listed as paid leads with no cost (on main they were not)',
      gaps({ months: {} }) === 'Direct Mail,Facebook,Google LSA,Nextdoor', gaps({ months: {} }));
    ok('once that month\'s spend is entered they drop off the list, as Thumbtack always did',
      gaps({ months: { '2026-12': { facebook: 1000, nextdoor: 1000, google_lsa: 1000, direct_mail: 1000 } } }) === '', gaps({ months: { '2026-12': { facebook: 1000, nextdoor: 1000, google_lsa: 1000, direct_mail: 1000 } } }));
    ok('negative control: an unpaid source is never listed', !/Referral/.test(gaps({ months: {} })));
  }

  T.done();
})();
