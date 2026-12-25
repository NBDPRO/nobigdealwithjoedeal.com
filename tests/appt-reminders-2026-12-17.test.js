/**
 * tests/appt-reminders-2026-12-17.test.js
 *
 * Appointment reminders (Stronger Summit game plan row 13, flag apptReminders):
 * docs/pro/js/appt-reminders-logic.js + appt-reminders.js (the "Reminders due"
 * section of the Follow-up board), functions/appt-reminder-templates.js and the
 * ar_* keys on the existing fileLeadTextDraft callable. Pins:
 *   1. which reminder is due at a given time: day before (28 h to 3 h before),
 *      about 2 hours before (3 h to 30 min), about 10 minutes before (30 min
 *      before to 10 min after); never two at once; client and server agree;
 *   2. the list: Cal.com bookings and timed scheduled visits, cancelled out,
 *      Done stamped = not offered again (a moved start is), closed leads out,
 *      unlinked bookings counted;
 *   3. consent skips, counted and said: do-not-contact, declined texting, STOP /
 *      Do Not Text on the lead, no textable phone;
 *   4. the three wordings: exact text with first name, company name and the
 *      appointment time; banned words; a missing or forged time is refused;
 *   5. the callable: dark behind apptReminders; the SERVER reads the appointment
 *      and fills the time (a time sent by the client is ignored); no appointment
 *      due = nothing filed; a STOP number = nothing filed; a draft, never a send;
 *   6. the DOM section in a vm sandbox: flag off = renders, reads and writes
 *      nothing; Draft sends only a key; Done writes one lead field and a note;
 *   7. wiring: lazy bundle, board hook, strict CSP, manifest.
 * Synthetic data only (ZZ_QA). Run: node tests/appt-reminders-2026-12-17.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
async function until(fn, what) {
  for (let i = 0; i < 400; i++) { if (fn()) return true; await tick(); }
  throw new Error('timed out waiting for ' + what);
}

const A = require(path.join(ROOT, 'docs/pro/js/appt-reminders-logic.js'));
const EB = require(path.join(ROOT, 'docs/pro/js/estimate-follow-board.js'));
const EF = require(path.join(ROOT, 'docs/pro/js/estimate-followups.js'));
const SW = require(path.join(ROOT, 'docs/pro/js/schedule-window.js'));
const T = require(path.join(ROOT, 'functions/appt-reminder-templates.js'));
const PD = require(path.join(ROOT, 'functions/pixel-draft-logic.js'));

const H = 3600000, MIN = 60000;
const NY = 'America/New_York';
// Wed Dec 17 2026, 10:00 AM in New York (EST, UTC-5).
const NOW = Date.UTC(2026, 11, 17, 15);
const KEYS = ['ar_day_before', 'ar_two_hours', 'ar_on_my_way'];
const opts = { tz: NY, sw: SW, isHardStop: EB.isHardStop, canText: EB.canText, isClosedLead: EF.isClosedLead };
const lead = (id, over) => Object.assign({ id, firstName: 'ZZ_QA', lastName: id, phone: '5135550100', stage: 'contacted' }, over);

console.log('1. which reminder is due');
{
  const S = NOW + 24 * H;
  ok('24 h out: the day-before reminder', A.dueKey(S, NOW) === 'ar_day_before');
  ok('day before opens exactly 28 h out, not a minute earlier', A.dueKey(NOW + 28 * H, NOW) === 'ar_day_before' && A.dueKey(NOW + 28 * H + MIN, NOW) === null);
  ok('3 h out: the 2-hour reminder takes over (day before closed)', A.dueKey(NOW + 3 * H, NOW) === 'ar_two_hours' && A.dueKey(NOW + 3 * H + 1, NOW) === 'ar_day_before');
  ok('2 h out: the 2-hour reminder', A.dueKey(NOW + 2 * H, NOW) === 'ar_two_hours');
  ok('30 min out: on my way takes over', A.dueKey(NOW + 30 * MIN, NOW) === 'ar_on_my_way' && A.dueKey(NOW + 30 * MIN + 1, NOW) === 'ar_two_hours');
  ok('10 min out: on my way', A.dueKey(NOW + 10 * MIN, NOW) === 'ar_on_my_way');
  ok('on my way stays due until 10 min after the start, then nothing', A.dueKey(NOW - 10 * MIN + 1, NOW) === 'ar_on_my_way' && A.dueKey(NOW - 10 * MIN, NOW) === null);
  let overlaps = 0;
  for (let t = -20 * MIN; t <= 30 * H; t += 5 * MIN) overlaps += KEYS.filter((k) => A.isDue(k, NOW + t, NOW)).length > 1 ? 1 : 0;
  ok('never two reminders due at once for one appointment (5-minute sweep, 30 h)', overlaps === 0);
  let agree = true;
  for (let t = -20 * MIN; t <= 30 * H; t += 7 * MIN) KEYS.forEach((k) => { if (A.isDue(k, NOW + t, NOW) !== T.isDue(k, NOW + t, NOW)) agree = false; });
  ok('the client list and the server use the same windows', agree && A.REMINDERS.map((r) => r.key).join() === T.TEMPLATE_KEYS.join()
    && A.REMINDERS.every((r) => r.openMs === T.WINDOWS[r.key].openMs && r.closeMs === T.WINDOWS[r.key].closeMs));
  const pts = A.points(lead('p', { apptRemindersDone: { ['ar_day_before_' + (NOW + 2 * H)]: NOW - 20 * H } }), NOW + 2 * H, NOW);
  ok('the three points of one appointment: day before done, 2 hours due, 10 min later', pts.map((p) => p.state).join() === 'done,due,later', JSON.stringify(pts));
  ok('a point whose window closed unticked reads passed', A.points(lead('q'), NOW + 2 * H, NOW)[0].state === 'missed');
}

console.log('2. the list');
{
  const bookings = [
    { leadId: 'b1', startTime: { toMillis: () => NOW + 2 * H }, status: 'booked' },
    { leadId: 'b2', startTime: new Date(NOW + 20 * H), status: 'cancelled' },
    { leadId: null, startTime: new Date(NOW + 5 * H), status: 'booked' },
    { leadId: 'b3', startTime: new Date(NOW + 40 * H), status: 'booked' },
    { leadId: 'closed1', startTime: new Date(NOW + 5 * H), status: 'booked' },
  ];
  // s1: tomorrow 9:00 AM NY (23 h out). s2: same time as its booking (merged). s3: all-day (no time) = not an appointment.
  const leads = [
    lead('b1', { firstName: 'Bea' }), lead('b2'), lead('b3'),
    lead('s1', { firstName: 'Sol', scheduledDate: '2026-12-18', scheduledStart: '09:00' }),
    lead('s2', { scheduledDate: '2026-12-17', scheduledStart: '10:08' }),
    lead('s3', { scheduledDate: '2026-12-18' }),
    lead('closed1', { stage: 'lost' }),
  ];
  const b2 = bookings.concat([{ leadId: 's2', startTime: new Date(NOW + 8 * MIN), status: 'rescheduled' }]);
  const d = A.buildReminders(leads, b2, NOW, opts);
  ok('rows: the booking 2 h out, the visit 8 min out (booking + visit merged), the visit tomorrow 9 AM; soonest first',
    d.rows.map((r) => r.leadId + ':' + r.key).join() === 's2:ar_on_my_way,b1:ar_two_hours,s1:ar_day_before', d.rows.map((r) => r.leadId + ':' + r.key).join());
  ok('a cancelled booking, one 40 h out, an all-day date and a lost lead are out', !d.rows.some((r) => ['b2', 'b3', 's3', 'closed1'].indexOf(r.leadId) !== -1));
  ok('a booking matched to no customer is counted, not shown', d.unlinked === 1);
  const s1 = d.rows.filter((r) => r.leadId === 's1')[0];
  ok('a scheduled visit is read in the company zone: tomorrow 9:00 AM', s1.startMs === Date.UTC(2026, 11, 18, 14) && s1.when === 'Tomorrow · 9:00 AM' && s1.source === 'scheduled', s1.when);
  ok('the booking row says when, which reminder and where it came from', d.rows[1].when === 'Today · 12:00 PM' && d.rows[1].label === 'About 2 hours before' && d.rows[1].source === 'booking');
  const doneLead = Object.assign({}, leads[0], A.doneLocal(leads[0], 'ar_two_hours', NOW + 2 * H, NOW));
  ok('ticked Done: that reminder is not offered again', !A.buildReminders([doneLead], bookings, NOW, opts).rows.length);
  const moved = [{ leadId: 'b1', startTime: new Date(NOW + 2 * H + 30 * MIN), status: 'rescheduled' }];
  ok('...but a moved appointment (new start) is offered again', A.buildReminders([doneLead], moved, NOW, opts).rows.length === 1);
  ok('Done writes one dotted map field with the tick time', JSON.stringify(A.donePatch('ar_two_hours', NOW + 2 * H, NOW)) === JSON.stringify({ ['apptRemindersDone.ar_two_hours_' + (NOW + 2 * H)]: NOW }));
  ok('Done keeps the lead\'s other ticks locally', Object.keys(A.doneLocal({ apptRemindersDone: { x_1: 1 } }, 'ar_on_my_way', 5, NOW).apptRemindersDone).join() === 'x_1,ar_on_my_way_5');
  ok('the timeline note names the point and the time', A.noteText(d.rows[1]) === 'Appointment reminder logged (about 2 hours before) for Today · 12:00 PM.');
}

console.log('3. consent skips');
{
  const at = { scheduledDate: '2026-12-17', scheduledStart: '12:00' };
  const leads = [
    lead('ok', at),
    lead('dnc', Object.assign({ doNotContact: true }, at)),
    lead('dnc2', Object.assign({ dnc: true }, at)),
    lead('declined', Object.assign({ tcpaConsent: false }, at)),
    lead('stop', Object.assign({ smsOptedOut: true }, at)),
    lead('dnt', Object.assign({ doNotText: true }, at)),
    lead('nophone', Object.assign({ phone: '' }, at)),
  ];
  const d = A.buildReminders(leads, [], NOW, opts);
  ok('only the textable lead is listed', d.rows.map((r) => r.leadId).join() === 'ok');
  ok('skipped and counted: 2 do-not-contact, 4 with no text consent or no textable phone', d.skipped.dnc === 2 && d.skipped.noText === 4, JSON.stringify(d.skipped));
  ok('the board says how many were skipped', A.skippedLine(d.skipped) === '6 skipped: 2 do-not-contact, 4 with no text consent or no textable phone.');
  ok('nothing skipped says nothing', A.skippedLine({ dnc: 0, noText: 0 }) === '');
}

console.log('4. the three wordings');
{
  const NAMES = ['Acme Roofing'];
  ok('three ar_* keys, accepted by the callable', T.TEMPLATE_KEYS.join() === KEYS.join() && KEYS.every((k) => PD.isTemplateKey(k)));
  KEYS.forEach((k) => {
    const t = T.TEMPLATES[k];
    ok(k + ': no banned word (template list, inspection, assessment, matching)', !PD.FORBIDDEN_IN_TEMPLATE.test(t.line) && !/inspection|assessment|matching/i.test(t.line + t.reason)
      && !PD.FORBIDDEN_IN_TEMPLATE.test(t.reason.replace(/Appointment reminders:[^.]*\./, '')));
  });
  const one = (k, merge, first) => PD.buildLeadTextDraft(k, { firstName: first === undefined ? 'Maria' : first }, NAMES, merge);
  const day = one('ar_day_before', { day: 'tomorrow', time: '9:00 AM' });
  ok('day before: exact text', !day.error && day.body.indexOf('Hi Maria, this is Acme Roofing. A quick reminder that we are set to see you tomorrow at 9:00 AM. If that time no longer works, just reply and we will find another.') === 0, JSON.stringify(day));
  const two = one('ar_two_hours', { day: 'today', time: '12:00 PM' });
  ok('2 hours: exact text', !two.error && two.body.indexOf('Hi Maria, this is Acme Roofing. A quick reminder that we will see you today at 12:00 PM. Reply here if anything has changed.') === 0, JSON.stringify(two));
  const omw = one('ar_on_my_way', { day: 'today', time: '10:15 AM' });
  ok('10 minutes: "on my way" exact text', !omw.error && omw.body.indexOf('Hi Maria, this is Acme Roofing. I am on my way and should be there in about 10 minutes for our 10:15 AM appointment.') === 0, JSON.stringify(omw));
  ok('every one carries the STOP line and stays short (under 320 characters)', [day, two, omw].every((d) => /STOP/i.test(d.body) && d.body.length < 320));
  ok('no first name on file: "Hi, this is ..."', /^Hi, this is Acme Roofing\. I am on my way/.test(one('ar_on_my_way', { day: 'today', time: '1:05 PM' }, '').body));
  ok('the company name comes from the profile (another tenant)', /^Hi Maria, this is Lakeside Exteriors\./.test(PD.buildLeadTextDraft('ar_two_hours', { firstName: 'Maria' }, ['Lakeside Exteriors'], { day: 'today', time: '1:00 PM' }).body));
  ok('no time: refused, nothing built', one('ar_day_before', null).code === 'no_appointment' && one('ar_on_my_way', { day: 'today' }).code === 'no_appointment');
  ok('a forged time or day is refused, never typed into a text', one('ar_two_hours', { day: 'today', time: '2:00 PM call 555-0100' }).code === 'no_appointment'
    && one('ar_day_before', { day: 'tomorrow <b>', time: '9:00 AM' }).code === 'no_appointment' && one('ar_two_hours', { day: 'today', time: '13:00 PM' }).code === 'no_appointment');
  ok('the other templates ignore a merge and build as before', PD.buildLeadTextDraft('fu_reply_ack', { firstName: 'Maria' }, NAMES, { time: '9:00 AM' }).body === PD.buildLeadTextDraft('fu_reply_ack', { firstName: 'Maria' }, NAMES).body);
  ok('positive control: the banned-word scan can fail', PD.FORBIDDEN_IN_TEMPLATE.test('We will waive your deductible'));
  const ww = (ms) => T.whenWords(ms, NOW, NY);
  ok('server words: today / tomorrow / a weekday, 12-hour time in the company zone', JSON.stringify(ww(NOW + 2 * H)) === '{"day":"today","time":"12:00 PM"}'
    && JSON.stringify(ww(Date.UTC(2026, 11, 18, 14))) === '{"day":"tomorrow","time":"9:00 AM"}' && ww(Date.UTC(2026, 11, 19, 14, 30)).day === 'Saturday' && ww(Date.UTC(2026, 11, 19, 14, 30)).time === '9:30 AM');
  ok('just after midnight UTC is still today in New York', ww(Date.UTC(2026, 11, 18, 2)).day === 'today' && ww(Date.UTC(2026, 11, 18, 2)).time === '9:00 PM');
}

// ── the callable ─────────────────────────────────────────────────────────────
let DB;
function fakeDb() {
  const docs = new Map();
  const snap = (p) => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => docs.get(p) });
  const mk = (p) => ({ id: p.split('/').pop(), path: p, get: async () => snap(p), set: async (v) => { docs.set(p, Object.assign({}, v)); },
    create: async (v) => { if (docs.has(p)) { const e = new Error('6 ALREADY_EXISTS'); e.code = 6; throw e; } docs.set(p, Object.assign({}, v)); } });
  const queries = [];
  const collection = (name) => {
    const filters = [];
    const q = {
      where(f, op, v) { filters.push([f, op, v]); return q; },
      limit() { return q; },
      async get() {
        queries.push(name + ':' + filters.map((x) => x.join('')).join('&'));
        const hits = [...docs.keys()].filter((k) => k.indexOf(name + '/') === 0 && k.split('/').length === 2)
          .map((k) => ({ id: k.split('/')[1], data: () => docs.get(k) }))
          .filter((d) => filters.every(([f, op, v]) => op === '==' && d.data()[f] === v));
        return { docs: hits, empty: !hits.length, size: hits.length, forEach: (fn) => hits.forEach(fn) };
      },
    };
    return q;
  };
  return { docs, doc: mk, collection, queries };
}
DB = fakeDb();
// firebase-functions is stubbed only when functions/ deps are not installed (a bare checkout); CI uses the real one.
let haveFns = true;
try { require.resolve('firebase-functions/v2/https', { paths: [path.join(ROOT, 'functions')] }); } catch (e) { haveFns = false; }
class StubHttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const origLoad = Module._load;
Module._load = function (request) {
  if (!haveFns && request === 'firebase-functions/v2/https') return { onCall: (o, fn) => ({ run: (req) => fn(req) }), HttpsError: StubHttpsError };
  if (!haveFns && request === 'firebase-functions/v2') return { logger: { info() {}, warn() {}, error() {}, debug() {} } };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => DB, FieldValue: { serverTimestamp: () => ({ toMillis: () => Date.now() }) } };
  if (request === 'firebase-admin/auth') return { getAuth: () => ({ getUser: async (uid) => ({ uid, disabled: false, customClaims: {} }) }) };
  if (/upstash-ratelimit$/.test(request)) return { enforceRateLimit: async () => ({ count: 1 }) };
  return origLoad.apply(this, arguments);
};
const M = require(path.join(ROOT, 'functions/pixel-draft.js'));
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const call = async (data) => { try { return { r: await M.fileLeadTextDraft.run({ auth: { uid: NBD, token: {} }, data, rawRequest: {} }) }; } catch (e) { return { err: e }; } };
const inbox = () => [...DB.docs.keys()].filter((k) => /^agent_inbox\//.test(k));
function seed(flags, leadOver, bookings) {
  DB = fakeDb();
  DB.docs.set('leads/ok1', Object.assign({ userId: NBD, companyId: NBD, firstName: 'Maria', phone: '(513) 555-0147', tcpaConsent: true, stage: 'contacted' }, leadOver || {}));
  (bookings || []).forEach((b, i) => DB.docs.set('appointments/bk' + i, b));
  Object.keys(flags || {}).forEach((k) => DB.docs.set('feature_flags/' + k, flags[k]));
}

(async () => {
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    console.log('5. the callable');
    const booked = [{ leadId: 'ok1', userId: NBD, startTime: { toMillis: () => NOW + 2 * H }, status: 'booked' }];
    for (const [label, flags] of [['no flag docs', {}], ['flag false', { _default: { apptReminders: false } }], ['followUpBoard on is not enough', { _default: { followUpBoard: true } }], ['per-user false beats default true', { _default: { apptReminders: true }, [NBD]: { apptReminders: false } }]]) {
      seed(flags, null, booked);
      for (const k of KEYS) {
        const x = await call({ leadId: 'ok1', template: k });
        ok(label + ' / ' + k + ': not_allowed, nothing filed', x.r && x.r.status === 'not_allowed' && x.r.code === 'feature_off' && inbox().length === 0, JSON.stringify(x.r || (x.err && x.err.message)));
      }
    }
    seed({ _default: { apptReminders: true } }, null, booked);
    const on = await call({ leadId: 'ok1', template: 'ar_two_hours', time: '3:00 AM', day: 'Sunday', text: 'ZZ forged words' });
    const item = DB.docs.get(inbox()[0]) || {};
    ok('flag on + a booking 2 h out: files exactly one draft_text', on.r && on.r.status === 'filed' && inbox().length === 1 && item.kind === 'draft_text', JSON.stringify(on.r || (on.err && on.err.message)));
    ok('...with the time the SERVER read from the booking (the client\'s "time" is ignored)', /see you today at 12:00 PM\./.test(item.text) && !/3:00 AM|Sunday|ZZ forged/.test(item.text), item.text);
    ok('...signed with the company from the profile defaults, with the STOP line', /^Hi Maria, this is No Big Deal/.test(item.text) && /STOP/i.test(item.text), item.text);
    ok('...pending for the owner, never a send', item.status === 'pending' && item.pixelTemplate === 'ar_two_hours' && ![...DB.docs.keys()].some((k) => /^sms_log\//.test(k)));
    ok('...and it read the bookings by this lead only', DB.queries.some((q) => q === 'appointments:leadId==ok1'));
    const wrongPoint = await call({ leadId: 'ok1', template: 'ar_day_before' });
    ok('the day-before key for an appointment 2 h out: no_appointment, nothing more filed', wrongPoint.r && wrongPoint.r.code === 'no_appointment' && inbox().length === 1);

    seed({ _default: { apptReminders: true } }, { scheduledDate: '2026-12-18', scheduledStart: '09:00' }, []);
    const visit = await call({ leadId: 'ok1', template: 'ar_day_before' });
    ok('a timed scheduled visit tomorrow 9 AM: the day-before draft says "tomorrow at 9:00 AM"', visit.r && visit.r.status === 'filed' && /set to see you tomorrow at 9:00 AM\./.test((DB.docs.get(inbox()[0]) || {}).text || ''), JSON.stringify(visit.r));

    seed({ _default: { apptReminders: true } }, null, [{ leadId: 'ok1', startTime: new Date(NOW + 5 * MIN), status: 'cancelled' }]);
    const none = await call({ leadId: 'ok1', template: 'ar_on_my_way' });
    ok('only a cancelled booking: no_appointment, nothing filed', none.r && none.r.status === 'not_allowed' && none.r.code === 'no_appointment' && inbox().length === 0);

    seed({ _default: { apptReminders: true } }, { tcpaConsent: false }, booked);
    const declined = await call({ leadId: 'ok1', template: 'ar_two_hours' });
    ok('declined texting on the form: cannot_text, nothing filed', declined.r && declined.r.code === 'cannot_text' && inbox().length === 0);
    seed({ _default: { apptReminders: true } }, null, booked);
    DB.docs.set('sms_opt_outs/' + require(path.join(ROOT, 'functions/sms-optout.js')).optOutKey('(513) 555-0147'), { phone: '5135550147' });
    const stopped = await call({ leadId: 'ok1', template: 'ar_two_hours' });
    ok('a STOP on the register: not drafted, nothing filed', stopped.r && stopped.r.status === 'not_allowed' && inbox().length === 0, JSON.stringify(stopped.r));

    seed({ _default: { apptReminders: true } }, null, booked);
    await call({ leadId: 'ok1', template: 'ar_two_hours' });
    const again = await call({ leadId: 'ok1', template: 'ar_two_hours' });
    ok('a second tap the same day: already_filed, still one draft', again.r && again.r.status === 'already_filed' && inbox().length === 1);
  } finally { Date.now = realNow; }

  console.log('6. the section in a sandbox');
  const SRC = read('docs/pro/js/appt-reminders.js');
  function boot(o) {
    o = o || {};
    const handlers = {};
    const document = { addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); } };
    const listened = () => Object.keys(handlers).map((k) => k + ':' + handlers[k].length).join();
    const calls = [], writes = [], notes = [], reads = [];
    const win = {
      document, _leads: o.leads || [], _userClaims: o.claims || {}, _user: { uid: 'u1' }, _companyProfile: {},
      NBDFlags: { enabled: (n) => !!o.flag && n === 'apptReminders' },
      NBDApptRemindersLogic: A, NBDEstimateFollowBoard: { _pure: o.eb || EB }, NBDScheduleWindow: SW,
      NBDEstimateFollowups: Object.assign({}, EF, { callable: async (name, data) => { calls.push({ name, data }); return { ok: true, status: 'filed', message: 'Draft filed. Nothing was texted.' }; } }),
      db: {}, doc: (db, c, id) => ({ c, id }), serverTimestamp: () => 'SERVER_TS',
      updateDoc: async (ref, patch) => { writes.push({ ref, patch }); },
      addDoc: async (col, data) => { notes.push({ col, data }); },
      getDocs: async (q) => { reads.push(q); return { docs: (o.bookings || []).map((b, i) => ({ id: 'bk' + i, data: () => b })) }; },
      query: (...a) => a, where: (...a) => a, collection: (...a) => a[1],
    };
    win.window = win;
    vm.runInNewContext(SRC, { window: win, document, console, Date, Promise, Math, JSON, String, Object, Array, Number, Intl }, { filename: 'appt-reminders.js' });
    const target = (attrs) => { const t = { getAttribute: (n) => (attrs[n] === undefined ? null : attrs[n]) }; t.closest = () => t; return t; };
    return { win, calls, writes, notes, reads, listened, act: (attrs) => (handlers.click || []).forEach((fn) => fn({ target: target(attrs) })) };
  }
  const realNow2 = Date.now;
  Date.now = () => NOW;
  try {
    const leads = () => [lead('ZZ_A', { firstName: 'Ana', lastName: 'Appt', scheduledDate: '2026-12-17', scheduledStart: '12:00' }), lead('ZZ_D', { doNotContact: true, scheduledDate: '2026-12-17', scheduledStart: '12:30' })];
    {
      const e = boot({ flag: false, leads: leads() });
      let painted = 0;
      e.win.NBDApptReminders.open(() => painted++);
      e.act({ 'data-ar-act': 'draft', 'data-ar-id': 'ZZ_A', 'data-ar-key': 'ar_two_hours' });
      e.act({ 'data-ar-act': 'done', 'data-ar-id': 'ZZ_A', 'data-ar-key': 'ar_two_hours', 'data-ar-start': String(NOW + 2 * H) });
      await tick();
      ok('flag off: no section, no read, no callable, no write', e.win.NBDApptReminders.html() === '' && e.reads.length === 0 && e.calls.length === 0 && e.writes.length === 0 && painted === 0);
    }
    for (const role of ['viewer', 'member']) {
      const e = boot({ flag: true, claims: { role }, leads: leads() });
      e.win.NBDApptReminders.open(() => {});
      await tick();
      ok('flag on but ' + role + ': no section, no read', e.win.NBDApptReminders.html() === '' && e.reads.length === 0);
    }
    {
      const e = boot({ flag: true, leads: leads(), bookings: [{ leadId: null, startTime: new Date(NOW + 4 * H), status: 'booked' }] });
      let painted = 0;
      e.win.NBDApptReminders.open(() => painted++);
      await until(() => painted > 0 && e.reads.length === 1, 'bookings read');
      const q = JSON.stringify(e.reads[0]);
      ok('opening reads the rep\'s own bookings only, in a window from 15 min ago to 29 h ahead', /"appointments"/.test(q) && /"userId","==","u1"/.test(q) && q.indexOf(new Date(NOW - 15 * MIN).toISOString()) !== -1 && q.indexOf(new Date(NOW + 29 * H).toISOString()) !== -1, q);
      const h = e.win.NBDApptReminders.html();
      ok('section: "Reminders due", the customer, the time, the point and the three points', /Reminders due/.test(h) && /Ana Appt/.test(h) && /Today · 12:00 PM/.test(h) && /About 2 hours before/.test(h) && /Day before: passed/.test(h) && /2 hours: due now/.test(h) && /10 min: later/.test(h));
      ok('says nothing sends from here, and how many were skipped and why', /nothing sends from here/.test(h) && /1 skipped: 1 do-not-contact\./.test(h) && /1 online booking is not linked to a customer yet\./.test(h));
      ok('the do-not-contact lead is not listed', !/ZZ_D/.test(h));
      e.act({ 'data-ar-act': 'draft', 'data-ar-id': 'ZZ_A', 'data-ar-key': 'ar_two_hours' });
      await until(() => e.calls.length === 1, 'draft');
      ok('Draft text sends exactly a lead id and a template key to fileLeadTextDraft (no time, no words)', e.calls[0].name === 'fileLeadTextDraft' && Object.keys(e.calls[0].data).sort().join() === 'leadId,template' && e.calls[0].data.template === 'ar_two_hours');
      await until(() => /Draft waiting in your Agent inbox/.test(e.win.NBDApptReminders.html()), 'waiting note');
      ok('filing a draft writes nothing to the lead', e.writes.length === 0 && e.notes.length === 0);
      const start = Date.UTC(2026, 11, 17, 17);
      e.act({ 'data-ar-act': 'done', 'data-ar-id': 'ZZ_A', 'data-ar-key': 'ar_two_hours', 'data-ar-start': String(start) });
      await until(() => e.writes.length === 1 && e.notes.length === 1, 'done');
      ok('Done writes one field on that lead: apptRemindersDone.<key>_<start>', e.writes[0].ref.id === 'ZZ_A' && Object.keys(e.writes[0].patch).join() === 'apptRemindersDone.ar_two_hours_' + start && e.writes[0].patch['apptRemindersDone.ar_two_hours_' + start] === NOW);
      ok('...and logs the touch as a timeline note (internal, typed sms, source appt_reminder)', e.notes[0].col === 'notes' && e.notes[0].data.leadId === 'ZZ_A' && e.notes[0].data.userId === 'u1' && e.notes[0].data.type === 'sms' && e.notes[0].data.source === 'appt_reminder');
      await until(() => !/Ana Appt/.test(e.win.NBDApptReminders.html()), 'row gone');
      ok('...and the row leaves the list', /No appointment reminders due right now/.test(e.win.NBDApptReminders.html()));
      ok('nothing in the section can send: the only callable is fileLeadTextDraft', e.calls.every((c) => c.name === 'fileLeadTextDraft'));
    }
    {
      const e = boot({ flag: true, leads: leads() });
      e.win.getDocs = async () => { throw new Error('permission-denied'); };
      let painted = 0;
      e.win.NBDApptReminders.open(() => painted++);
      await until(() => painted > 0, 'failed read');
      ok('a failed bookings read is said, and scheduled visits still show', /Online bookings could not be read/.test(e.win.NBDApptReminders.html()) && /Ana Appt/.test(e.win.NBDApptReminders.html()));
    }
    {
      const seen = [];
      const spyEb = Object.assign({}, EB, { canText: (l) => { seen.push(l.id); return EB.canText(l); }, isHardStop: (l) => { seen.push('hs:' + l.id); return EB.isHardStop(l); } });
      const e = boot({ flag: true, eb: spyEb, leads: [lead('ZZ_X', { firstName: '<img src=x>', lastName: '"Q"', scheduledDate: '2026-12-17', scheduledStart: '12:00' })] });
      let painted = 0;
      e.win.NBDApptReminders.open(() => painted++);
      await until(() => painted > 0, 'paint');
      const h = e.win.NBDApptReminders.html();
      ok('the consent check is the existing one (estimate-follow-board isHardStop + canText), called for the lead', seen.indexOf('hs:ZZ_X') !== -1 && seen.indexOf('ZZ_X') !== -1);
      ok('a customer name from a public form is escaped before it reaches innerHTML', h.indexOf('&lt;img src=x&gt; &quot;Q&quot;') !== -1 && h.indexOf('<img') === -1);
      ok('one delegated listener, on click, and nothing else', e.listened() === 'click:1', e.listened());
    }
  } finally { Date.now = realNow2; }

  console.log('7. wiring and strict CSP');
  const code = strip(SRC), logic = strip(read('docs/pro/js/appt-reminders-logic.js')), tpl = strip(read('functions/appt-reminder-templates.js'));
  ok('no inline event handler, inline style, inline script, eval or new Function in the new client files', !/\son[a-z]+\s*=\s*["']|style=|<script|\beval\(|new Function\(/i.test(code + logic));
  ok('no send path, no scheduler and no cost / margin field in the new files', !/\bfetch\(|XMLHttpRequest|sendBeacon|mailto:|sms:|sms_log|sendSms|setTimeout|setInterval|onSchedule|\b(cost|margin|contractor)\w*/i.test(code + logic + tpl));
  // dark-features.js run for real: the bundle and its flag.
  {
    const listeners = {};
    const win = { ScriptLoader: { bundles: {}, loadBundle(n) { win.loaded.push(n); } }, loaded: [], NBDFlags: { enabled: (n) => n === 'apptReminders', isLoaded: () => true }, addEventListener(t, fn) { listeners[t] = fn; } };
    vm.runInNewContext(read('docs/pro/js/dark-features.js'), { window: win, Object, Array, String });
    const bundle = (win.ScriptLoader.bundles.apptreminders || []).map((s) => s.split('?')[0]);
    ok('lazy bundle apptreminders: estimate board (canText), then the logic, then the section', bundle.join() === 'js/estimate-follow-board.js,js/appt-reminders-logic.js,js/appt-reminders.js', bundle.join());
    ok('the bundle loads only with the apptReminders flag (and nothing else loads with it)', win.NBDDarkFeatures.flags.apptReminders === 'apptreminders' && win.loaded.join() === 'apptreminders', win.loaded.join());
  }
  // follow-up-board.js run for real with a stand-in section: it asks for the html, opens and closes it.
  {
    const F = require(path.join(ROOT, 'docs/pro/js/follow-up-board-logic.js'));
    const handlers = {}, seen = [];
    const overlay = { innerHTML: '', scrollTop: 0, setAttribute() {}, querySelector() { return null; } };
    const btn = { id: 'followUpBoardBtn', hidden: true, getAttribute() { return null; } };
    btn.closest = () => btn;
    const body = { appendChild(n) { n.parentNode = body; }, removeChild(n) { n.parentNode = null; } };
    const document = { readyState: 'complete', body, activeElement: null, getElementById: (id) => (id === 'followUpBoardBtn' ? btn : null), createElement: () => overlay, addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); } };
    const win = {
      document, _leads: [], _userClaims: {}, _user: { uid: 'u1' }, NBDFlags: { enabled: (n) => n === 'followUpBoard', load: () => Promise.resolve() },
      NBDEstimateFollowups: EF, NBDEstimateFollowBoard: { _pure: EB }, NBDFollowUpLogic: F,
      NBDApptReminders: { html: () => { seen.push('html'); return '<section data-zz="ar"></section>'; }, open: (fn) => seen.push('open:' + typeof fn), close: () => seen.push('close') },
      getDocs: async () => ({ docs: [] }), query: () => 0, where: () => 0, collection: () => 0, db: {}, addEventListener() {},
    };
    win.window = win;
    vm.runInNewContext(read('docs/pro/js/follow-up-board.js'), { window: win, document, setTimeout: () => 0, setInterval: () => 0, console, Date, Promise, Math, JSON, String, Object, Array, Number });
    await win.NBDFollowUpBoard.open();
    const shown = overlay.innerHTML.indexOf('data-zz="ar"') !== -1;
    win.NBDFollowUpBoard.close();
    ok('the Follow-up board opens the section with its repaint, shows its html, and closes it', seen.indexOf('open:function') !== -1 && seen.indexOf('html') !== -1 && shown && seen[seen.length - 1] === 'close', seen.join());
  }
  const manifest = read('tests/ci-manifest.json');
  ok('this test is in the CI manifest', manifest.indexOf('"appt-reminders-2026-12-17.test.js"') !== -1);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
