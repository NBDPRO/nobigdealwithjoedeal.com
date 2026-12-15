/**
 * tests/reengage-logic-2026-12-10.test.js - the Re-engage queue's pure rules (docs/pro/js/reengage-logic.js).
 *
 *   - config: the tenant's own "days" setting, sanitised; two tenants get two lists from the same leads
 *   - toMs / lastTouch: every stamp shape and every kind of touch; the newest wins; updatedAt, a storm report,
 *     a follow-up date and a portal open are never read
 *   - quietDays: CALENDAR days in the tenant's zone. Midnight and both daylight-saving weeks are pinned, a
 *     second day counter written a different way agrees over a sweep, and the runner's own zone never matters
 *   - eligible / list: one case per rule, the sort, search before the cap, the cap and the true total
 *   - holdFor, sourceLabel, the three drafts and their wording rules for four tenant shapes, the consent gates
 *     (checked against Call Brief's own functions)
 *   - the module reads no clock, no global and no network, and never changes what it is given
 *
 * Run: node tests/reengage-logic-2026-12-10.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');

const FILE = 'docs/pro/js/reengage-logic.js';
const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
const R = require(path.join(PRO_JS, 'reengage-logic.js'));
const NS = require(path.join(PRO_JS, 'next-step-logic.js'));
const Fixer = require(path.join(PRO_JS, 'lead-source-fixer.js'));
const Numbers = require(path.join(PRO_JS, 'numbers-logic.js'));
const Claim = require(path.join(PRO_JS, 'claim-wording-filter.js'));
const Scan = require('./lib/outbound-template-scan');

const T = K.suite('RE-ENGAGE QUEUE: the pure rules (' + FILE + ')');
const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const ok = (name, cond, detail) => T.ok(name, !!cond, detail === undefined ? undefined : show(detail));
const same = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want });
const quiet = (fn) => { try { return fn(); } catch (e) { return 'threw: ' + (e && e.message); } };

// ── fixtures ────────────────────────────────────────────────────────────────
const DAY = 86400000, HOUR = 3600000, MIN = 60000;
const NY = 'America/New_York', CHI = 'America/Chicago';
const NOW = Date.parse('2026-12-10T17:00:00Z');   // Thursday Dec 10 2026, noon Eastern
const TODAY = '2026-12-10';
const ago = (days) => NOW - days * DAY;           // noon Eastern that many calendar days back (no clock change in between)
/** What window._leads holds for a stamp: a Firestore Timestamp. */
const stamp = (ms) => ({ seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6, toMillis() { return ms; }, toDate() { return new Date(ms); } });
/** A stamp that is still on its way to the server. */
const SENTINEL = { _methodName: 'serverTimestamp' };
/** An open lead, added 90 days ago, last contacted 30 days ago, nothing planned. */
const lead = (over) => Object.assign({
  id: 'L1', firstName: 'Dana', lastName: 'Smith', address: '12 Elm St, Florence, KY 41042', phone: '(513) 555-0100',
  stage: 'inspected', _stageKey: 'inspected', _stageRole: 'active',
  createdAt: stamp(ago(90)), stageStartedAt: stamp(ago(90)), lastContactedAt: stamp(ago(30)),
}, over || {});
const opts = (over) => Object.assign({ nowMs: NOW, todayYmd: TODAY, tz: NY, days: 21, calls: [] }, over || {});
/** A lead with nothing but the day it was added, long ago. */
const bare = (over) => Object.assign({ id: 'L1', createdAt: stamp(ago(300)), stageStartedAt: stamp(ago(300)) }, over || {});
/** A loaded call row (a text day has channel 'text'). */
const row = (over) => Object.assign({ id: 'c1', leadId: 'L1', channel: 'call', status: 'noted', callType: 'customer', startedAtMs: ago(1) }, over || {});
/** An object that records which of its fields are looked at. */
function watched(obj) {
  const seen = new Set();
  return { seen: seen, proxy: new Proxy(obj, { get(t, k, r) { if (typeof k === 'string') seen.add(k); return Reflect.get(t, k, r); } }) };
}
function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.keys(v).forEach((k) => deepFreeze(v[k])); }
  return v;
}
/** Run fn with the runner's own zone set to something else, then put it back. */
const zoneBefore = process.env.TZ;
function underZone(zone, fn) {
  process.env.TZ = zone;
  try { return fn(); } finally { if (zoneBefore === undefined) delete process.env.TZ; else process.env.TZ = zoneBefore; }
}
/** A second calendar-day counter, written differently from the module's (en-US parts, then a UTC date difference). */
const partsFor = {};
function dayParts(ms, tz) {
  const f = partsFor[tz] || (partsFor[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' }));
  const p = {};
  f.formatToParts(new Date(ms)).forEach((x) => { p[x.type] = Number(x.value); });
  return p;
}
function daysByParts(touchMs, nowMs, tz) {
  const a = dayParts(touchMs, tz), b = dayParts(nowMs, tz);
  return Math.max(0, (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY);
}
let seed = 20261210;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
/** One character that takes two UTF-16 units. Cut between them and what is left cannot be URL-encoded. */
const EMOJI = String.fromCodePoint(0x1F44D);
/** Can this text go into an sms: or mailto: link? (phone-share.js builds both with encodeURIComponent.) */
const linkable = (s) => quiet(() => encodeURIComponent(s).length >= 0);

// ════════════════════════════════════════════════════════════════════════════
T.section('1. The tenant setting: config(profile)');
{
  same('a stored whole number is used', R.config({ reengage: { days: 30 } }), { days: 30 });
  same('7 and 365 are the ends of the range', [R.config({ reengage: { days: 7 } }).days, R.config({ reengage: { days: 365 } }).days], [7, 365]);
  same('6 and 366 are outside it and read as 21', [R.config({ reengage: { days: 6 } }).days, R.config({ reengage: { days: 366 } }).days], [21, 21]);
  const badDays = [null, undefined, '30', '', 21.5, NaN, Infinity, -30, 0, true, false, [30], { valueOf() { return 30; } }, new Number(30), BigInt(30)]
    .map((v) => R.config({ reengage: { days: v } }).days);
  ok('anything that is not a whole number from 7 to 365 reads as 21 (null, a string, a float, NaN, a boolean, an object)', badDays.every((d) => d === 21), badDays.join(','));
  const badProfiles = [undefined, null, 'x', 5, true, [], {}, { reengage: null }, { reengage: 'x' }, { reengage: 30 }, { reengage: [] }, { reengage: {} },
    { reengage: { Days: 30 } }, { days: 30 }, { leadWait: { days: 30 } }, () => ({ reengage: { days: 30 } })].map((p) => R.config(p));
  ok('a missing map, a map of the wrong shape or a profile that is not an object reads as 21', badProfiles.every((c) => JSON.stringify(c) === '{"days":21}'), badProfiles);
  const profile = { reengage: { days: 30 } };
  const first = R.config(profile);
  first.days = 99;
  ok('each call returns a fresh object (changing one answer changes no other)', R.config(profile) !== R.config(profile) && R.config(profile).days === 30 && profile.reengage.days === 30);
  const wp = watched({ companyName: 'Acme Roofing', leadWait: { minutes: 5 }, reengage: { days: 45 } });
  same('config reads only its own map on the profile', [R.config(wp.proxy).days, [...wp.seen]], [45, ['reengage']]);
  same('a frozen profile is fine: config never writes', quiet(() => R.config(deepFreeze({ reengage: { days: 14 } })).days), 14);
  same('validDays is the same rule, for the settings editor', [7, 21, 365, 6, 366, 21.5, '21', null, undefined, NaN].map(R.validDays), [true, true, true, false, false, false, false, false, false, false]);
  same('the defaults are exported', [R.DEFAULT_DAYS, R.MIN_DAYS, R.MAX_DAYS, R.MAX_ROWS, R.DEFAULT_TZ], [21, 7, 365, 25, 'America/New_York']);
}

// ════════════════════════════════════════════════════════════════════════════
T.section('2. Stamps: toMs(value)');
{
  same('a number is ms', R.toMs(NOW), NOW);
  same('a fraction of a ms is dropped', R.toMs(1765000000000.7), 1765000000000);
  same('a Firestore Timestamp (toMillis)', R.toMs(stamp(NOW)), NOW);
  same('an object with only toMillis()', R.toMs({ toMillis: () => NOW }), NOW);
  same('{ seconds, nanoseconds }', R.toMs({ seconds: 1765000000, nanoseconds: 500000000 }), 1765000000500);
  same('{ seconds } alone', R.toMs({ seconds: 1765000000 }), 1765000000000);
  same('{ _seconds, _nanoseconds } (a stamp that came through JSON)', R.toMs({ _seconds: 1765000000, _nanoseconds: 250000000 }), 1765000000250);
  same('an object with only toDate()', R.toMs({ toDate: () => new Date(NOW) }), NOW);
  same('a Date', R.toMs(new Date(NOW)), NOW);
  same('an ISO string with Z', R.toMs('2026-12-01T10:00:00Z'), Date.UTC(2026, 11, 1, 10));
  same('what toISOString() writes', R.toMs(new Date(NOW + 123).toISOString()), NOW + 123);
  same('an ISO string with an offset', [R.toMs('2026-12-01T10:00:00-05:00'), R.toMs('2026-12-01T10:00:00+0530')], [Date.UTC(2026, 11, 1, 15), Date.UTC(2026, 11, 1, 4, 30)]);
  same('fractions of a second', [R.toMs('2026-12-01T10:00:00.5Z'), R.toMs('2026-12-01T10:00:00.123456789Z')], [Date.UTC(2026, 11, 1, 10, 0, 0, 500), Date.UTC(2026, 11, 1, 10, 0, 0, 123)]);
  same('a date alone is that day at 00:00 UTC', R.toMs('2026-12-01'), Date.UTC(2026, 11, 1));
  same('a date and time with no offset is read as UTC', [R.toMs('2026-12-01T10:00:00'), R.toMs('2026-12-01 10:00'), R.toMs('  2026-12-01T10:00  ')], [Date.UTC(2026, 11, 1, 10), Date.UTC(2026, 11, 1, 10), Date.UTC(2026, 11, 1, 10)]);
  same('...whatever zone the device is in', ['Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata', 'UTC'].map((z) => underZone(z, () => R.toMs('2026-12-01T10:00:00'))), [1, 2, 3, 4].map(() => Date.UTC(2026, 11, 1, 10)));
  same('a leap day is a date in a leap year only', [R.toMs('2028-02-29'), R.toMs('2027-02-29')], [Date.UTC(2028, 1, 29), 0]);
  const notStamps = [null, undefined, '', ' ', 0, -5, 0.4, NaN, Infinity, -Infinity, true, false, [], {}, SENTINEL, 'SERVER_TS', () => NOW, Symbol('x'), BigInt(5),
    '1', '12', '2026', 'Friday', 'tomorrow', '12/15/2026', 'Dec 15, 2026', '1765000000000', '2026-02-30', '2026-13-01', '2026-00-10', '2026-12-32', '2026-12-1',
    '2026-12-01T24:00:00Z', '2026-12-01T10:60:00Z', '2026-12-01T10:00:61Z', '2026-12-01T10:00:00+25:00', '2026-12-01Z', '2026-12-01T10Z', '0026-12-01', '1969-12-31',
    new Date(NaN), { toMillis() { throw new Error('unreadable'); } }, { toMillis: () => NaN }, { toMillis: () => '1765000000000' }, { toDate: () => 'x' },
    { toDate() { throw new Error('unreadable'); } }, { seconds: 'x' }, { seconds: NaN }, { seconds: -5 }, { nanoseconds: 5 }];
  const wrong = notStamps.map((v, i) => (quiet(() => R.toMs(v)) === 0 ? -1 : i)).filter((i) => i >= 0);
  ok('anything else is 0 and never throws: nothing, a serverTimestamp sentinel, a word, a number in a string, Feb 30, a broken Timestamp', wrong.length === 0, 'index ' + wrong.join(','));
  ok('control: Date.parse would have taken four of those ("1", "2026", "Dec 15, 2026", "2026-02-30")', ['1', '2026', 'Dec 15, 2026', '2026-02-30'].every((s) => Number.isFinite(Date.parse(s)) && R.toMs(s) === 0));
}

// ════════════════════════════════════════════════════════════════════════════
T.section('3. Last touch: lastTouch(lead, calls, nowMs)');
{
  const STAMP_KINDS = [['lastContactedAt', 'contact'], ['lastRepMessageAt', 'reply'], ['lastOutboundAt', 'reply'], ['lastEstimateNudgeAt', 'reply'], ['firstRespondedAt', 'reply'],
    ['lastInboundAt', 'customer'], ['lastHomeownerMessageAt', 'customer'], ['lastCallbackAt', 'customer'], ['lastUploadAt', 'file'], ['lastSharedAt', 'file']];
  for (const [field, kind] of STAMP_KINDS) same(field + ' reads as "' + kind + '"', R.lastTouch(bare({ [field]: stamp(ago(40)) }), [], NOW), { atMs: ago(40), kind: kind });
  same('a stage move (stageStartedAt well after createdAt) reads as "stage"', R.lastTouch(bare({ stageStartedAt: stamp(ago(50)) }), [], NOW), { atMs: ago(50), kind: 'stage' });
  same('a lead with only the day it was added reads as "added"', R.lastTouch(bare(), [], NOW), { atMs: ago(300), kind: 'added' });
  same('a call yesterday while every stamp on the lead is old: the call', R.lastTouch(bare(), [row()], NOW), { atMs: ago(1), kind: 'call' });
  same('a text day yesterday: the text', R.lastTouch(bare(), [row({ channel: 'text' })], NOW), { atMs: ago(1), kind: 'text' });
  same('the customer reaching out yesterday is activity', R.lastTouch(bare({ lastContactedAt: stamp(ago(60)), lastInboundAt: stamp(ago(1)) }), [], NOW), { atMs: ago(1), kind: 'customer' });
  same('the answer is exactly { atMs, kind }', Object.keys(R.lastTouch(bare(), [row()], NOW)).sort(), ['atMs', 'kind']);

  const born = ago(300);
  same('stageStartedAt 2 minutes after createdAt is the creation stamp, not a move: "added"', R.lastTouch({ id: 'L1', createdAt: stamp(born), stageStartedAt: stamp(born + 2 * MIN) }, [], NOW), { atMs: born, kind: 'added' });
  same('...one ms past 2 minutes it is a stage move', R.lastTouch({ id: 'L1', createdAt: stamp(born), stageStartedAt: stamp(born + 2 * MIN + 1) }, [], NOW), { atMs: born + 2 * MIN + 1, kind: 'stage' });
  same('...and the same instant (one write stamps both) is "added"', R.lastTouch({ id: 'L1', createdAt: stamp(born), stageStartedAt: stamp(born) }, [], NOW), { atMs: born, kind: 'added' });
  same('stageStartedAt with no createdAt is still a date', R.lastTouch({ id: 'L1', stageStartedAt: stamp(born) }, [], NOW), { atMs: born, kind: 'stage' });

  const hinted = (type) => R.lastTouch(bare({ lastContactedAt: stamp(ago(40)), lastContactType: type }), [], NOW).kind;
  same('lastContactType names the channel of a contact stamp (the customer page logs a text as "sms")', ['call', 'text', 'sms', 'email', 'SMS', ' Email '].map(hinted), ['call', 'text', 'text', 'email', 'text', 'email']);
  same('...an unknown or missing type stays "contact"', [undefined, null, '', 'visit', 'constructor', 7, {}].map(hinted), ['contact', 'contact', 'contact', 'contact', 'contact', 'contact', 'contact']);

  // every stamp set, each a day older than the one before; then one at a time is made the newest
  const all = { id: 'L1', createdAt: stamp(ago(300)), stageStartedAt: stamp(ago(70)) };
  STAMP_KINDS.forEach(([field], i) => { all[field] = stamp(ago(60 + i)); });
  same('with every stamp set, the newest one is the touch', R.lastTouch(all, [], NOW), { atMs: ago(60), kind: 'contact' });
  const newest = STAMP_KINDS.map(([field, kind]) => JSON.stringify(R.lastTouch(Object.assign({}, all, { [field]: stamp(ago(30)) }), [], NOW)) === JSON.stringify({ atMs: ago(30), kind: kind }));
  ok('...whichever one that is (each of the ten in turn)', newest.every(Boolean), newest);
  same('...a stage move newer than all of them wins', R.lastTouch(Object.assign({}, all, { stageStartedAt: stamp(ago(10)) }), [], NOW), { atMs: ago(10), kind: 'stage' });
  same('...and a loaded call newer still wins over the lot', R.lastTouch(Object.assign({}, all, { stageStartedAt: stamp(ago(10)) }), [row({ startedAtMs: ago(2) })], NOW), { atMs: ago(2), kind: 'call' });
  same('the newest of several rows', R.lastTouch(bare(), [row({ startedAtMs: ago(9) }), row({ id: 'c2', channel: 'text', startedAtMs: ago(3) }), row({ id: 'c3', startedAtMs: ago(5) })], NOW), { atMs: ago(3), kind: 'text' });

  same('a row for someone else is not this lead\'s', R.lastTouch(bare(), [row({ leadId: 'L2' })], NOW).kind, 'added');
  same('a row with no customer on it matches nobody', [undefined, null, ''].map((id) => R.lastTouch(bare(), [row({ leadId: id })], NOW).kind), ['added', 'added', 'added']);
  same('...not even a lead that has no id itself', R.lastTouch({ createdAt: stamp(ago(300)) }, [row({ leadId: undefined }), row({ leadId: 'undefined' })], NOW), { atMs: ago(300), kind: 'added' });
  same('...nor a lead whose id is the word "undefined" or "null"', [R.lastTouch({ id: 'undefined', createdAt: stamp(ago(300)) }, [row({ leadId: undefined })], NOW).kind, R.lastTouch({ id: 'null', createdAt: stamp(ago(300)) }, [row({ leadId: null })], NOW).kind,
    R.list([lead({ id: 'undefined' }), lead({ id: 'null' })], opts({ calls: [row({ leadId: undefined }), row({ leadId: null })] })).total], ['added', 'added', 2]);
  same('ids match as text (7 and "7" are the same lead)', R.lastTouch({ id: 7, createdAt: stamp(ago(300)) }, [row({ leadId: '7' })], NOW).kind, 'call');
  same('personal and spam rows are skipped', [row({ status: 'personal' }), row({ callType: 'personal' }), row({ callType: 'spam' })].map((c) => R.lastTouch(bare(), [c], NOW).kind), ['added', 'added', 'added']);
  same('control: a customer call still being transcribed counts', R.lastTouch(bare(), [row({ status: 'pending', callType: undefined })], NOW).kind, 'call');
  same('calls is optional (none, or something that is not a list)', [undefined, null, {}, 'x', 5].map((c) => quiet(() => R.lastTouch(bare(), c, NOW).kind)), ['added', 'added', 'added', 'added', 'added']);
  same('a list with holes in it is fine', quiet(() => R.lastTouch(bare(), [null, undefined, 5, 'x', row()], NOW).kind), 'call');

  same('a stamp more than 60 seconds ahead of now is ignored', R.lastTouch(bare({ lastContactedAt: stamp(NOW + 60001) }), [], NOW).kind, 'added');
  same('...exactly 60 seconds ahead is clock skew and still counts', R.lastTouch(bare({ lastContactedAt: stamp(NOW + 60000) }), [], NOW), { atMs: NOW + 60000, kind: 'contact' });
  same('...a call row in the future is ignored too', R.lastTouch(bare(), [row({ startedAtMs: NOW + DAY })], NOW).kind, 'added');
  same('...a future createdAt does not hide a real stage stamp', R.lastTouch({ id: 'L1', createdAt: stamp(NOW + DAY), stageStartedAt: stamp(ago(30)) }, [], NOW), { atMs: ago(30), kind: 'stage' });
  same('...every date in the future: no touch at all', R.lastTouch({ id: 'L1', createdAt: stamp(NOW + DAY), lastContactedAt: stamp(NOW + 2 * DAY) }, [], NOW), null);
  same('a stamp still on its way to the server is no stamp', R.lastTouch(bare({ lastContactedAt: SENTINEL, lastInboundAt: 'SERVER_TS' }), [], NOW).kind, 'added');

  const tie = ago(40);
  same('tie: a call row beats the contact stamp the server copied from it', R.lastTouch(bare({ lastContactedAt: stamp(tie) }), [row({ startedAtMs: tie })], NOW), { atMs: tie, kind: 'call' });
  same('tie: a call row beats a text row, in either order', [[row({ startedAtMs: tie }), row({ id: 't', channel: 'text', startedAtMs: tie })], [row({ id: 't', channel: 'text', startedAtMs: tie }), row({ startedAtMs: tie })]].map((rows) => R.lastTouch(bare(), rows, NOW).kind), ['call', 'call']);
  const tied = { lastContactedAt: stamp(tie), lastRepMessageAt: stamp(tie), lastInboundAt: stamp(tie), lastUploadAt: stamp(tie), stageStartedAt: stamp(tie) };
  const without = (...fields) => { const o = Object.assign({}, tied); fields.forEach((f) => { delete o[f]; }); return R.lastTouch(bare(o), [row({ channel: 'text', startedAtMs: tie })], NOW).kind; };
  const withoutRows = (...fields) => { const o = Object.assign({}, tied); fields.forEach((f) => { delete o[f]; }); return R.lastTouch(Object.assign({ id: 'L1', createdAt: stamp(ago(300)) }, o), [], NOW).kind; };
  same('tie: the table\'s order decides (text row, contact, reply, customer, file, stage)',
    [without(), withoutRows(), withoutRows('lastContactedAt'), withoutRows('lastContactedAt', 'lastRepMessageAt'), withoutRows('lastContactedAt', 'lastRepMessageAt', 'lastInboundAt'), withoutRows('lastContactedAt', 'lastRepMessageAt', 'lastInboundAt', 'lastUploadAt')],
    ['text', 'contact', 'reply', 'customer', 'file', 'stage']);

  const base = bare({ lastContactedAt: stamp(ago(40)) });
  const yesterday = stamp(ago(1));
  const bumped = Object.assign({}, base, { updatedAt: yesterday, lastActivityAt: yesterday, followUp: '2026-12-09', hailHit: { at: yesterday, foundAt: yesterday, sizeInches: 2 },
    lastPortalOpenAt: yesterday, portalOpenedAt: yesterday, lastViewedAt: yesterday, estimateViewedAt: yesterday, notesUpdatedAt: yesterday, lastWinbackAt: yesterday,
    reviewRequestedAt: yesterday, snoozedUntil: yesterday, closedAt: yesterday, importedAt: yesterday, nextStepHold: { action: '*', untilMs: ago(1), kind: 'snooze' } });
  same('updatedAt bumped yesterday changes nothing (nor do the other stamps that are not contact)', R.lastTouch(bumped, [], NOW), { atMs: ago(40), kind: 'contact' });
  const TOUCH_FIELDS = ['id', 'lastContactedAt', 'lastContactType', 'lastRepMessageAt', 'lastOutboundAt', 'lastEstimateNudgeAt', 'firstRespondedAt', 'lastInboundAt',
    'lastHomeownerMessageAt', 'lastCallbackAt', 'lastUploadAt', 'lastSharedAt', 'stageStartedAt', 'createdAt'];
  const w = watched(bumped);
  R.lastTouch(w.proxy, [row()], NOW);
  ok('lastTouch looks at the stamps in its table and at nothing else on the lead', [...w.seen].every((k) => TOUCH_FIELDS.includes(k)) && TOUCH_FIELDS.every((k) => w.seen.has(k)), [...w.seen]);
  ok('...never updatedAt, lastActivityAt, followUp, hailHit or a portal open', ['updatedAt', 'lastActivityAt', 'followUp', 'hailHit', 'lastPortalOpenAt'].every((k) => !w.seen.has(k)), [...w.seen]);

  same('every stored shape works as a lead stamp (ISO string, { seconds }, Date, number)',
    R.lastTouch({ id: 'L1', createdAt: new Date(ago(300)).toISOString(), lastContactedAt: { seconds: ago(40) / 1000 }, lastInboundAt: new Date(ago(50)), lastUploadAt: ago(60) }, [], NOW), { atMs: ago(40), kind: 'contact' });
  same('no lead, or something that is not one: null', [null, undefined, 'x', 5, true, {}].map((l) => quiet(() => R.lastTouch(l, [row()], NOW))), [null, null, null, null, null, null]);
  same('with no clock given nothing can be called the future', R.lastTouch(bare({ lastContactedAt: stamp(NOW + DAY) }), []), { atMs: NOW + DAY, kind: 'contact' });
  same('frozen input is fine: lastTouch never writes', quiet(() => R.lastTouch(deepFreeze(bare({ lastContactedAt: ago(40) })), deepFreeze([row()]), NOW).kind), 'call');
}

// ════════════════════════════════════════════════════════════════════════════
T.section('4. Quiet days: quietDays(lead, calls, nowMs, tz), calendar days in the tenant\'s zone');
{
  const touched = (ms) => ({ id: 'p', lastContactedAt: ms });
  // [what, touch, read, calendar days in Eastern, what floor(ms / day) would say]. Each recomputed by hand and by a scratch script.
  const PINS = [
    ['a touch at 23:59:59 ET on Nov 18 read at 00:00:01 ET on Dec 10 is 22 days', '2026-11-19T04:59:59Z', '2026-12-10T05:00:01Z', 22, 21],
    ['a touch at 00:00:01 ET on Nov 19, same read, is 21 days', '2026-11-19T05:00:01Z', '2026-12-10T05:00:01Z', 21, 21],
    ['fall-back week: 00:30 ET Oct 25 to 23:45 ET Nov 14 2026 is 20 days', '2026-10-25T04:30:00Z', '2026-11-15T04:45:00Z', 20, 21],
    ['spring-forward week: 23:30 ET Feb 28 to 00:10 ET Mar 22 2027 is 22 days', '2027-03-01T04:30:00Z', '2027-03-22T04:10:00Z', 22, 20],
  ];
  for (const [what, touchIso, readIso, days, byMs] of PINS) {
    const t = Date.parse(touchIso), n = Date.parse(readIso);
    same(what + ' (dividing the ms would say ' + byMs + ')', [R.quietDays(touched(t), [], n, NY), Math.floor((n - t) / DAY), daysByParts(t, n, NY)], [days, byMs, days]);
  }
  same('the same day is 0', R.quietDays(touched(NOW - 3 * HOUR), [], NOW, NY), 0);
  same('23:59 to 00:01 is 1 day, two minutes apart', R.quietDays(touched(Date.parse('2026-12-10T04:59:00Z')), [], Date.parse('2026-12-10T05:01:00Z'), NY), 1);
  same('2026-12-10T02:00Z is still Dec 9 in Eastern', [R.ymdIn(Date.parse('2026-12-10T02:00:00Z'), NY), R.quietDays(touched(Date.parse('2026-12-10T02:00:00Z')), [], NOW, NY)], ['2026-12-09', 1]);
  same('never negative: a stamp 30 seconds ahead that already falls on tomorrow reads 0', R.quietDays(touched(Date.parse('2026-12-10T05:00:10Z')), [], Date.parse('2026-12-10T04:59:40Z'), NY), 0);
  same('the loaded calls count: a call 3 days ago is 3 days quiet, whatever the lead says', R.quietDays(lead(), [row({ startedAtMs: ago(3) })], NOW, NY), 3);
  same('no usable date: null, not 0', [R.quietDays({ id: 'p' }, [], NOW, NY), R.quietDays(null, [], NOW, NY), R.quietDays({ id: 'p', lastContactedAt: SENTINEL }, [], NOW, NY)], [null, null, null]);
  same('no usable now: null (never "today" by accident)', [undefined, null, NaN, 0, -1, '2026-12-10', Infinity, 1e300].map((n) => quiet(() => R.quietDays(lead(), [], n, NY))), [null, null, null, null, null, null, null, null]);

  const late = touched(Date.parse('2026-11-19T04:59:59Z')), early = Date.parse('2026-12-10T05:00:01Z');
  same('no zone, an empty one, or one the browser does not know reads as Eastern', [undefined, null, '', 'Mars/Phobos', 42].map((z) => quiet(() => R.quietDays(late, [], early, z))), [22, 22, 22, 22, 22]);
  same('control: the same two instants are 21 days apart on a UTC calendar', R.quietDays(late, [], early, 'UTC'), 21);
  const chiTouch = touched(Date.parse('2026-11-19T05:30:00Z')), chiRead = Date.parse('2026-12-10T06:30:00Z');   // 23:30 Nov 18 and 00:30 Dec 10 in Chicago
  same('a Chicago tenant counts its own days: 22 there, 21 in Eastern, for the same two instants', [R.quietDays(chiTouch, [], chiRead, CHI), R.quietDays(chiTouch, [], chiRead, NY)], [22, 21]);

  same('ymdIn: the day an instant falls on in a zone', [R.ymdIn(Date.parse('2026-12-10T04:59:59Z'), NY), R.ymdIn(Date.parse('2026-12-10T05:00:00Z'), NY), R.ymdIn(NOW), R.ymdIn(NOW, CHI), R.ymdIn(NOW, 'Pacific/Auckland')],
    ['2026-12-09', '2026-12-10', '2026-12-10', '2026-12-10', '2026-12-11']);
  same('ymdIn: no usable instant is no day (never today by accident)', [undefined, null, NaN, 0, -1, 'x', Infinity, 1e300, 8.64e15].map((v) => quiet(() => R.ymdIn(v, NY))), ['', '', '', '', '', '', '', '', '']);
  same('daysBetween counts whole calendar days', [R.daysBetween('2026-11-18', '2026-12-10'), R.daysBetween('2026-12-10', '2026-12-10'), R.daysBetween('2026-10-25', '2026-11-14'), R.daysBetween('2027-02-28', '2027-03-22'), R.daysBetween('2028-02-28', '2028-03-01'), R.daysBetween('2026-12-31', '2027-01-01')],
    [22, 0, 20, 22, 2, 1]);

  // The second counter must agree everywhere, not just on the four pins.
  const ZONES = [NY, CHI, 'America/Denver', 'America/Los_Angeles', 'America/Phoenix', 'America/Anchorage', 'Pacific/Honolulu', 'America/St_Johns', 'UTC', 'Europe/London', 'Asia/Kolkata', 'Australia/Lord_Howe', 'Pacific/Auckland'];
  const from = Date.UTC(2026, 0, 1), span = Date.UTC(2028, 0, 1) - from;
  let compared = 0;
  const off = [];
  for (const z of ZONES) {
    for (let i = 0; i < 300; i++) {
      const t = Math.floor(from + rnd() * span), n = t + Math.floor(rnd() * 60 * DAY);
      const got = R.quietDays(touched(t), null, n, z), want = daysByParts(t, n, z);
      compared++;
      if (got !== want && off.length < 5) off.push([z, new Date(t).toISOString(), new Date(n).toISOString(), got, want]);
    }
  }
  ok('3,900 random pairs of instants in 13 zones (half-hour and 45-minute offsets included): the two counters agree', compared === 3900 && off.length === 0, off);
  let stepped = 0;
  const offDst = [];
  for (const z of [NY, CHI]) {
    for (const start of [Date.UTC(2026, 9, 31), Date.UTC(2027, 2, 13)]) {             // the weekends the clocks change
      for (let t = start; t < start + 60 * HOUR; t += 17 * MIN) {
        for (const gap of [21 * DAY - 3 * HOUR, 21 * DAY, 21 * DAY + 3 * HOUR, 22 * DAY - HOUR]) {
          for (const pair of [[t, t + gap], [t - gap, t]]) {                              // the change sits at the touch end, then at the read end
            const got = R.quietDays(touched(pair[0]), null, pair[1], z), want = daysByParts(pair[0], pair[1], z);
            stepped++;
            if (got !== want && offDst.length < 5) offDst.push([z, new Date(pair[0]).toISOString(), new Date(pair[1]).toISOString(), got, want]);
          }
        }
      }
    }
  }
  ok('every 17 minutes across both clock-change weekends, at either end of a three-week gap: the two counters agree', stepped > 6000 && offDst.length === 0, offDst.length ? offDst : stepped);

  const pinsNow = () => JSON.stringify(PINS.map((p) => R.quietDays(touched(Date.parse(p[1])), [], Date.parse(p[2]), NY)).concat(R.quietDays(chiTouch, [], chiRead, CHI), R.ymdIn(NOW, NY)));
  const elsewhere = ['Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata', 'UTC'].map((z) => underZone(z, pinsNow));
  ok('the device\'s own zone never matters: the same answers with the runner in Auckland, Los Angeles, Kolkata and UTC', elsewhere.every((s) => s === '[22,21,20,22,22,"2026-12-10"]'), elsewhere);
  same('control: the runner\'s zone really did change (local day of the same instant)', [underZone('Pacific/Auckland', () => new Date(NOW).getDate()), underZone('America/Los_Angeles', () => new Date(NOW).getDate())], [11, 10]);
}

// ════════════════════════════════════════════════════════════════════════════
T.section('5. Open leads: isOpenLead(lead, roleOf)');
{
  const st = (over) => Object.assign({ id: 'L1' }, over);
  same('new and active are open', [R.isOpenLead(st({ stage: 'new', _stageRole: 'new' })), R.isOpenLead(st({ stage: 'inspected', _stageRole: 'active' }))], [true, true]);
  same('won, lost and a job in production are not', ['won', 'lost', 'job'].map((r) => R.isOpenLead(st({ stage: 'some_stage', _stageRole: r }))), [false, false, false]);
  same('the persisted stageRole counts when the live one is missing', ['won', 'lost', 'job', 'active'].map((r) => R.isOpenLead(st({ stage: 'some_stage', stageRole: r }))), [false, false, false, true]);
  same('the live role (_stageRole) wins over the persisted one', [R.isOpenLead(st({ stage: 'some_stage', _stageRole: 'active', stageRole: 'lost' })), R.isOpenLead(st({ stage: 'some_stage', _stageRole: 'lost', stageRole: 'active' }))], [true, false]);
  same('a role that is not a role is skipped and the next source decides', R.isOpenLead(st({ stage: 'some_stage', _stageRole: 'banana', stageRole: 'won' })), false);
  same('closed, lost, complete, completed and contract_signed are closed by name, whatever the role says',
    ['closed', 'lost', 'complete', 'completed', 'contract_signed', 'Contract Signed', 'contract-signed', ' LOST '].map((s) => R.isOpenLead(st({ stage: s, _stageRole: 'active' }))), [false, false, false, false, false, false, false, false]);
  same('...on _stageKey or on the stored stage', [R.isOpenLead(st({ _stageKey: 'lost', stage: 'Went cold' })), R.isOpenLead(st({ _stageKey: 'inspected', stage: 'lost' }))], [false, false]);
  same('a tenant\'s custom lost stage is known by its stamped role', R.isOpenLead(st({ stage: 'went_cold', _stageKey: 'went_cold', _stageRole: 'lost' })), false);
  same('a built-in stage a tenant re-roled to won is closed for that tenant', R.isOpenLead(st({ stage: 'inspected', _stageKey: 'inspected', _stageRole: 'won' })), false);
  const asked = [];
  const roleOf = (k) => { asked.push(k); return k === 'went_cold' ? 'lost' : 'active'; };
  same('with no stamped role the caller\'s role function is asked, with the stage as stored and then in snake_case (once, when they are the same)',
    [R.isOpenLead(st({ _stageKey: 'went_cold', stage: 'Went Cold' }), roleOf), R.isOpenLead(st({ stage: 'Went Cold' }), roleOf), R.isOpenLead(st({ stage: 'inspected' }), roleOf), asked],
    [false, false, true, ['went_cold', 'Went Cold', 'went_cold', 'inspected']]);
  asked.length = 0;
  same('...and not asked at all when the lead carries its role', [R.isOpenLead(st({ stage: 'went_cold', _stageRole: 'active' }), roleOf), asked], [true, []]);
  same('...one that throws or answers nonsense leaves the name to decide', [R.isOpenLead(st({ stage: 'inspected' }), () => { throw new Error('no pipeline'); }), R.isOpenLead(st({ stage: 'inspected' }), () => 'banana'), R.isOpenLead(st({ stage: 'lost' }), () => 'banana')], [true, true, false]);
  same('a lead with no stage yet is open; nothing at all is not a lead', [R.isOpenLead(st({})), R.isOpenLead(null), R.isOpenLead(undefined), R.isOpenLead('x')], [true, false, false, false]);

  // An older record carries no stamped role, and its stage is a display name an older version of the CRM wrote ("Closed Won").
  // The page's role function (crm-stages.js) knows that name as written; it does not know its snake_case form, "closed_won",
  // which reads as a new lead there. So it is asked with the stage as stored first (final review, 2026-12-11).
  const realRole = (() => {
    const src = fs.readFileSync(path.join(PRO_JS, 'crm-stages.js'), 'utf8').replace(/export\s+function\s+/g, 'function ').replace(/export\s+const\s+/g, 'const ') + '\nthis.__out = { stageRole };';
    const box = { console: console, window: {} };
    vm.runInNewContext(src, box, { filename: 'crm-stages.js' });
    return box.__out.stageRole;
  })();
  const openWith = (stage) => R.isOpenLead(st({ stage: stage }), realRole);
  same('with the page\'s own role function: Closed Won, Closed Lost and In Progress (a job) are not open, in any case',
    ['Closed Won', 'closed won', 'CLOSED WON', 'Closed Lost', 'In Progress', 'in progress', 'Complete'].map(openWith), [false, false, false, false, false, false, false]);
  same('...and the open ones stay open: new, inspected, estimate sent, and a stage no list knows',
    ['New', 'New Lead', 'Inspected', 'Estimate Sent', 'Contacted', 'Negotiating', 'Went cold'].map(openWith), [true, true, true, true, true, true, true]);
  same('...a spelling that closes the lead wins over one that does not, and a role function that throws on one spelling still answers on the other',
    [R.isOpenLead(st({ stage: 'Went Cold' }), (k) => (k === 'went_cold' ? 'lost' : 'active')), R.isOpenLead(st({ stage: 'Went Cold' }), (k) => (k === 'Went Cold' ? 'lost' : 'active')),
      R.isOpenLead(st({ stage: 'Went Cold' }), (k) => { if (k === 'Went Cold') throw new Error('no such stage'); return 'lost'; })], [false, false, false]);
  same('...and one that never says closed keeps the lead open', [R.isOpenLead(st({ stage: 'Went Cold' }), () => 'active'), R.isOpenLead(st({ stage: 'Went Cold' }), () => 'new'), R.isOpenLead(st({ stage: 'Went Cold' }), () => '')], [true, true, true]);
}

// ════════════════════════════════════════════════════════════════════════════
T.section('6. Who is in the queue: eligible(lead, o), one case per rule');
{
  const inQ = (over, o) => R.eligible(lead(over), opts(o));
  ok('control: an open lead last contacted 30 days ago with nothing planned is in', inQ() === true);

  same('it needs an id', [undefined, null, ''].map((id) => inQ({ id: id })), [false, false, false]);
  same('deleted, archived, test data, a door-knock prospect and a sample lead are never in',
    ['deleted', 'isDeleted', 'archived', '_test', 'e2eTestData', 'isProspect', 'isSample'].map((f) => inQ({ [f]: true })).concat(inQ({ meter: 'sample' })), [false, false, false, false, false, false, false, false]);
  same('...control: the same fields set to no', [inQ({ deleted: false, archived: false, _test: false, e2eTestData: false, isProspect: false, isSample: false, meter: 'import' }), inQ({ meter: 'manual' })], [true, true]);
  same('...a yes stored as text or a number counts; a no stored as text does not', [inQ({ deleted: 'true' }), inQ({ archived: 1 }), inQ({ isProspect: 'yes' }), inQ({ archived: 'false' }), inQ({ deleted: '0' }), inQ({ isSample: 'no' })], [false, false, false, true, true, true]);

  same('won, lost and a job in production are not open', ['won', 'lost', 'job'].map((r) => inQ({ stage: 'some_stage', _stageKey: 'some_stage', _stageRole: r })), [false, false, false]);
  same('a signed contract is a sale, though its role is active', inQ({ stage: 'contract_signed', _stageKey: 'contract_signed', _stageRole: 'active' }), false);
  same('a tenant\'s custom lost stage (known only by _stageRole) is not open', inQ({ stage: 'went_cold', _stageKey: 'went_cold', _stageRole: 'lost' }), false);
  same('the caller\'s isOpen, when given, is the rule', [inQ({}, { isOpen: () => false }), inQ({ stage: 'lost', _stageKey: 'lost', _stageRole: 'lost' }, { isOpen: () => true }), inQ({}, { isOpen: () => { throw new Error('no pipeline'); } })], [false, true, false]);

  same('a lead the user may not change is not in; no rule given means they may', [inQ({}, { canChange: () => false }), inQ({}, { canChange: () => true }), inQ({}, { canChange: undefined }), inQ({}, { canChange: () => { throw new Error('no claims'); } })], [false, true, true, false]);
  const seenBy = [];
  const mine = lead();
  R.eligible(mine, opts({ canChange: (l) => { seenBy.push(l); return true; }, isOpen: (l) => { seenBy.push(l); return true; }, hasStep: (l) => { seenBy.push(l); return false; } }));
  ok('each callback is handed the lead itself', seenBy.length === 3 && seenBy.every((l) => l === mine));

  same('Do Not Contact is never in', [inQ({ doNotContact: true }), inQ({ dnc: true }), inQ({ doNotContact: 'true' }), inQ({ dnc: 1 }), inQ({ doNotContact: 'yes' })], [false, false, false, false, false]);
  same('...control: not marked, or marked no', [inQ({ doNotContact: false, dnc: false }), inQ({ doNotContact: 'false', dnc: 0 }), inQ({ doNotContact: null })], [true, true, true]);
  same('...Do Not Text alone still lists the lead (the text draft is what gets refused)', inQ({ doNotText: true, smsOptOut: true }), true);

  same('snoozed: out while the snooze runs, in once it has passed', [inQ({ snoozedUntil: stamp(NOW + DAY) }), inQ({ snoozedUntil: new Date(NOW + DAY) }), inQ({ snoozedUntil: NOW + DAY }), inQ({ snoozedUntil: Infinity }), inQ({ snoozedUntil: stamp(NOW - 1) }), inQ({ snoozedUntil: stamp(NOW) }), inQ({ snoozedUntil: 'someday' }), inQ({ snoozedUntil: null })],
    [false, false, false, false, true, true, true, true]);

  same('a hold still running keeps the lead out, WHATEVER its action (a step just dismissed must not land here)',
    ['*', 'call_back', 'follow_up_estimate', 're_engage', undefined].map((a) => inQ({ nextStepHold: { action: a, untilMs: NOW + DAY, kind: 'skip' } })), [false, false, false, false, false]);
  same('...the real holds: Done and Not this on a step, a snooze, and this queue\'s own',
    [NS.holdFor('done', 'call_back', NOW), NS.holdFor('skip', 'follow_up_estimate', NOW), NS.holdFor('snooze', null, NOW, NOW + 3 * DAY), R.holdFor('done', NOW), R.holdFor('skip', NOW)].map((h) => h && inQ({ nextStepHold: h })), [false, false, false, false, false]);
  same('...an expired hold is ignored (at its last ms too)', [inQ({ nextStepHold: { action: '*', untilMs: NOW - 1, kind: 'snooze' } }), inQ({ nextStepHold: { action: 're_engage', untilMs: NOW, kind: 'done' } })], [true, true]);
  same('...a hold that is not a hold is ignored', ['x', 5, {}, [], { untilMs: 'soon' }, { untilMs: null }, null].map((h) => inQ({ nextStepHold: h })), [true, true, true, true, true, true, true]);
  same('...a hold with no end, or a Timestamp for one, still holds', [inQ({ nextStepHold: { action: '*', untilMs: Infinity } }), inQ({ nextStepHold: { action: '*', untilMs: stamp(NOW + DAY) } })], [false, false]);

  same('a follow-up date ahead, or today: the rep has a plan, out', [inQ({ followUp: '2026-12-11' }), inQ({ followUp: '2027-03-01' }), inQ({ followUp: '2026-12-10' })], [false, false, false]);
  same('...a follow-up date that has passed: in', [inQ({ followUp: '2026-12-09' }), inQ({ followUp: '2026-01-05' })], [true, true]);
  same('...with a time part: the first 10 characters are the date', [inQ({ followUp: '2026-12-15T09:00' }), inQ({ followUp: '2026-12-15 09:00:00' }), inQ({ followUp: '2026-12-10T00:00:00.000Z' }), inQ({ followUp: '2026-12-01T09:00' })], [false, false, false, true]);
  same('...something that is not a date is no date', ['Friday', '12/25/2026', '', '   ', null, undefined, 'tbd', '2026-02-30', '2026-13-45', '9999-99-99', true, {}].map((f) => inQ({ followUp: f })), [true, true, true, true, true, true, true, true, true, true, true, true]);
  same('...a Date or Timestamp follow-up is read as its day in the tenant\'s zone',
    [inQ({ followUp: new Date(NOW + DAY) }), inQ({ followUp: stamp(Date.parse('2026-12-10T06:00:00Z')) }), inQ({ followUp: stamp(Date.parse('2026-12-10T03:00:00Z')) })], [false, false, true]);
  same('...for a Chicago tenant the same Timestamp (00:30 Eastern, 23:30 the night before in Chicago) was yesterday: in there, out in Eastern',
    [inQ({ followUp: stamp(Date.parse('2026-12-10T05:30:00Z')) }, { tz: CHI, todayYmd: undefined }), inQ({ followUp: stamp(Date.parse('2026-12-10T05:30:00Z')) }, { tz: NY, todayYmd: undefined })], [true, false]);
  same('...today is the day the caller passes; without one it is today in the tenant\'s zone',
    [inQ({ followUp: '2026-12-10' }, { todayYmd: '2026-12-11' }), inQ({ followUp: '2026-12-11' }, { todayYmd: undefined }), inQ({ followUp: '2026-12-09' }, { todayYmd: undefined }), inQ({ followUp: '2026-12-10' }, { todayYmd: 'today' })], [true, false, true, false]);

  // The view's Snooze (call-center-view.js holdStep) writes two things: a hold that ends at the start of the day it names
  // (NS.holdFor('snooze', ...)) and that same day as followUp. Next steps lets the lead back on that day (it parks only on
  // followUp > today), so the toast "Snoozed Dana to 2026-12-11" has to mean the same here, not one day later (final review, 2026-12-11).
  const EST = (ymd) => Date.parse(ymd + 'T05:00:00Z');          // midnight Eastern, standard time
  const snoozedTo = (ymd, midnight, over) => Object.assign({ nextStepHold: NS.holdFor('snooze', null, NOW, midnight === undefined ? EST(ymd) : midnight), followUp: ymd }, over || {});
  const at9 = (ymd) => ({ nowMs: Date.parse(ymd + 'T14:00:00Z'), todayYmd: undefined });   // 9:00 a.m. Eastern that day
  same('a Snooze keeps the lead out while it runs: tomorrow, 3 days, a week', ['2026-12-11', '2026-12-13', '2026-12-17'].map((d) => inQ(snoozedTo(d))), [false, false, false]);
  same('...and the lead is back ON the day the toast names, not the day after',
    [inQ(snoozedTo('2026-12-11'), at9('2026-12-11')), inQ(snoozedTo('2026-12-13'), at9('2026-12-13')), inQ(snoozedTo('2026-12-17'), at9('2026-12-17'))], [true, true, true]);
  same('...and is still out the morning before that', [inQ(snoozedTo('2026-12-13'), at9('2026-12-12')), inQ(snoozedTo('2026-12-17'), at9('2026-12-16'))], [false, false]);
  same('...from a phone set to Pacific time (its midnight is 3 a.m. Eastern) the lead is back that day too', inQ(snoozedTo('2026-12-11', Date.parse('2026-12-11T08:00:00Z')), at9('2026-12-11')), true);
  // Snoozed on Friday 2026-10-30 to Monday 2026-11-02: the clocks went back on the Sunday, so Eastern midnight is 05:00Z, not 04:00Z.
  const fallBack = { nextStepHold: NS.holdFor('snooze', null, Date.parse('2026-10-30T16:00:00Z'), Date.parse('2026-11-02T05:00:00Z')), followUp: '2026-11-02', lastContactedAt: stamp(Date.parse('2026-09-01T16:00:00Z')) };
  same('...across the fall-back weekend: back on Monday morning, still out on the Sunday', [inQ(fallBack, { nowMs: Date.parse('2026-11-02T14:00:00Z'), todayYmd: undefined }), inQ(fallBack, { nowMs: Date.parse('2026-11-01T14:00:00Z'), todayYmd: undefined })], [true, false]);
  same('...a follow-up typed for today is still a plan: out, with no snooze or after an old snooze that named another day',
    [inQ({ followUp: '2026-12-10' }), inQ({ nextStepHold: NS.holdFor('snooze', null, NOW - 4 * DAY, EST('2026-12-08')), followUp: '2026-12-10' })], [false, false]);
  same('...a hold that is not a snooze never gives its end day back (Done and Not this write no follow-up date, so a typed one stands)',
    [inQ({ nextStepHold: { action: 'call_back', untilMs: EST('2026-12-10'), kind: 'done' }, followUp: '2026-12-10' }), inQ({ nextStepHold: { action: 're_engage', untilMs: EST('2026-12-10'), kind: 'skip' }, followUp: '2026-12-10' })], [false, false]);

  same('a lead with a Next step of its own is not in (it is on the list above)', [inQ({}, { hasStep: () => true }), inQ({}, { hasStep: () => false }), inQ({}, { hasStep: undefined }), inQ({}, { hasStep: () => { throw new Error('rules broke'); } })], [false, true, true, false]);

  same('no dates at all: not in (nothing says how long it has been quiet)', inQ({ createdAt: null, stageStartedAt: null, lastContactedAt: null }), false);
  same('20 days quiet is out, 21 is in, 22 is in', [20, 21, 22].map((d) => inQ({ lastContactedAt: stamp(ago(d)) })), [false, true, true]);
  same('...the tenant\'s number moves the line: at 30 days, 29 is out and 30 is in', [29, 30].map((d) => inQ({ lastContactedAt: stamp(ago(d)) }, { days: 30 })), [false, true]);
  same('...a number that is not a setting (a word, a float, under 7, over 365) reads as 21', ['soon', 21.5, 3, 400, null].map((d) => [inQ({ lastContactedAt: stamp(ago(20)) }, { days: d }), inQ({ lastContactedAt: stamp(ago(21)) }, { days: d })].join()), ['false,true', 'false,true', 'false,true', 'false,true', 'false,true']);
  same('...the caller\'s todayYmd is for the follow-up date only: it never moves the quiet-day count (that is nowMs in the zone)',
    [inQ({ lastContactedAt: stamp(ago(10)) }, { todayYmd: '2027-01-15' }), inQ({ lastContactedAt: stamp(ago(30)) }, { todayYmd: '2026-11-15' }), R.list([lead({ lastContactedAt: stamp(ago(30)) })], opts({ todayYmd: '2027-01-15' })).rows[0].quietDays], [false, true, 30]);
  same('a call 3 days ago in the loaded calls takes the lead out, though its own stamps are old', [inQ({}, { calls: [row({ startedAtMs: ago(3) })] }), inQ({}, { calls: [row({ leadId: 'L2', startedAtMs: ago(3) })] }), inQ({}, { calls: [row({ status: 'personal', startedAtMs: ago(3) })] })], [false, true, true]);
  same('the customer writing in yesterday takes it out; updatedAt bumped yesterday does not', [inQ({ lastInboundAt: stamp(ago(1)) }), inQ({ updatedAt: stamp(ago(1)), lastActivityAt: stamp(ago(1)), lastPortalOpenAt: stamp(ago(1)) })], [false, true]);
  same('a never-contacted lead added 40 days ago is in on the day it was added', inQ({ lastContactedAt: null, createdAt: stamp(ago(40)), stageStartedAt: stamp(ago(40)) }), true);
  same('with no usable clock nobody is in', [undefined, null, NaN, 0, 'now'].map((n) => quiet(() => inQ({}, { nowMs: n }))), [false, false, false, false, false]);
  same('no options at all: nobody is in, and nothing throws', [quiet(() => R.eligible(lead())), quiet(() => R.eligible(lead(), null)), quiet(() => R.eligible(null, opts())), quiet(() => R.eligible('x', opts()))], [false, false, false, false]);

  // The life of a row after each button (the view writes these; the queue only reads them).
  const done = lead({ lastContactedAt: NOW, nextStepHold: R.holdFor('done', NOW) });
  const at = (l, days) => R.eligible(l, { nowMs: NOW + days * DAY, tz: NY, days: 21 });
  same('after Done: out today, still out when the 7-day hold ends (contacted 8 days ago), back after 21 quiet days', [at(done, 0), at(done, 8), at(done, 20), at(done, 21)], [false, false, false, true]);
  const skipped = lead({ nextStepHold: R.holdFor('skip', NOW) });
  same('after Not this: out for 30 days, then back (nothing was stamped)', [at(skipped, 0), at(skipped, 29), at(skipped, 30), at(skipped, 31)], [false, false, true, true]);
}

// ════════════════════════════════════════════════════════════════════════════
T.section('7. The queue: list(leads, o)');
{
  const q = (id, days, over) => lead(Object.assign({ id: id, lastContactedAt: stamp(ago(days)) }, over || {}));
  const ids = (out) => out.rows.map((r) => r.lead.id);

  const a = q('a', 40), b = q('b', 22), c = q('c', 22, { lastContactedAt: stamp(ago(22) + HOUR) }), d = q('d', 21), e = q('e', 22);
  const sorted = R.list([a, b, c, d, e], opts());
  same('sorted by fewest quiet days, then the newest touch, then id', ids(sorted), ['d', 'c', 'b', 'e', 'a']);
  same('...whatever order the leads came in', ids(R.list([e, d, c, b, a], opts())), ['d', 'c', 'b', 'e', 'a']);
  same('the answer is { rows, total, held }', [Object.keys(sorted).sort(), sorted.total, sorted.held], [['held', 'rows', 'total'], 5, 0]);
  same('a row is { lead, quietDays, touch: { atMs, kind }, source }', [Object.keys(sorted.rows[0]).sort(), sorted.rows[0].quietDays, sorted.rows[0].touch, sorted.rows[0].source], [['lead', 'quietDays', 'source', 'touch'], 21, { atMs: ago(21), kind: 'contact' }, 'Source not confirmed']);
  ok('...and its lead is the very object that was passed in', sorted.rows[0].lead === d && sorted.rows[4].lead === a);
  same('each row carries its own days, touch and source', R.list([q('s1', 25, { confirmedSource: 'google' }), q('s2', 30, { source: 'Yelp', lastContactType: 'email' })], opts({ calls: [row({ leadId: 's1', channel: 'text', startedAtMs: ago(23) })] })).rows.map((r) => [r.lead.id, r.quietDays, r.touch.kind, r.source]),
    [['s1', 23, 'text', 'Google'], ['s2', 30, 'email', 'Yelp (not confirmed)']]);
  same('...and the caller\'s label functions reach the rows', R.list([q('s1', 25, { confirmedSource: 'thumbtack_paid' }), q('s2', 30, { source: 'Website - contact form' })], opts({ labelOf: Fixer.labelOf, normalize: Numbers.normalizeSource })).rows.map((r) => r.source),
    ['Thumbtack (paid lead)', 'Website (not confirmed)']);

  const forty = [];
  for (let i = 0; i < 40; i++) forty.push(q('x' + String(i).padStart(2, '0'), 21 + i));
  const capped = R.list(forty, opts());
  same('capped at 25 rows, with the true total', [capped.rows.length, capped.total, capped.held], [25, 40, 0]);
  same('...the 25 kept are the freshest', [ids(capped)[0], ids(capped)[24]], ['x00', 'x24']);
  same('exactly 25 is not capped; 26 is', [R.list(forty.slice(0, 25), opts()).rows.length, R.list(forty.slice(0, 26), opts()).rows.length, R.list(forty.slice(0, 26), opts()).total], [25, 25, 26]);

  const thirty = [];
  for (let i = 0; i < 27; i++) thirty.push(q('n' + String(i).padStart(2, '0'), 21 + i, { firstName: 'Pat', lastName: 'Jones', address: i + ' Oak Ave, Covington, KY' }));
  for (let i = 0; i < 3; i++) thirty.push(q('z' + i, 200 + i, { firstName: 'Zed', lastName: 'Quill', address: (50 + i) + ' Pine Rd, Erlanger, KY' }));
  const plain = R.list(thirty, opts());
  same('search runs BEFORE the cap: three people past row 25 are found by name', [plain.rows.length, plain.total, ids(plain).filter((id) => id[0] === 'z'), ids(R.list(thirty, opts({ q: 'zed' }))), R.list(thirty, opts({ q: 'zed' })).total], [25, 30, [], ['z0', 'z1', 'z2'], 3]);
  same('search looks at first name, last name, the two together, and the address; case and outer spaces do not matter',
    ['quill', 'zed quill', '  ZED  ', 'pine rd', 'ERLANGER', 'covington'].map((s) => R.list(thirty, opts({ q: s })).total), [3, 3, 3, 3, 3, 27]);
  same('...a search with no match lists nobody; an empty one (or not text) is no search', [R.list(thirty, opts({ q: 'nobody here' })).total, R.list(thirty, opts({ q: '   ' })).total, R.list(thirty, opts({ q: null })).total, R.list(thirty, opts({ q: 7 })).total], [0, 30, 30, 30]);
  same('...and it does not search the stage, the source or the phone', ['inspected', 'yelp', '555'].map((s) => R.list([q('p1', 30, { source: 'Yelp' })], opts({ q: s })).total), [0, 0, 0]);

  const heldSet = [q('ok1', 30), q('dnc1', 30, { doNotContact: true }), q('dnc2', 30, { dnc: 'yes', firstName: 'Zed' }),
    q('dncWon', 30, { doNotContact: true, _stageRole: 'won' }), q('dncFresh', 5, { doNotContact: true }), q('dncPlanned', 30, { doNotContact: true, followUp: '2026-12-20' }), q('dncDeleted', 30, { dnc: true, deleted: true })];
  const held = R.list(heldSet, opts());
  same('Do Not Contact leads are counted in held and never listed; only the ones that would otherwise be here count', [ids(held), held.total, held.held], [['ok1'], 1, 2]);
  same('...a search narrows held too', [R.list(heldSet, opts({ q: 'zed' })).held, R.list(heldSet, opts({ q: 'zed' })).total, R.list(heldSet, opts({ q: 'dana' })).held], [1, 0, 1]);
  same('...and one with a Next step of its own is on that list, so it is not counted here', R.list(heldSet, opts({ hasStep: (l) => l.id === 'dnc1' })).held, 1);
  const gateRefused = [true, 'true', 1, '1'].map((v, i) => [q('g' + i, 30, { doNotContact: v }), q('h' + i, 30, { dnc: v })]).reduce((x, y) => x.concat(y), []);
  same('every value Call Brief\'s gate reads as Do Not Contact keeps the lead out of the list', [R.list(gateRefused, opts()).total, R.list(gateRefused, opts()).held, gateRefused.every((l) => R.textGate(l).ok === false && R.emailGate(Object.assign({ email: 'pat@example.com' }, l)).ok === false)], [0, 8, true]);

  const byId = {};
  [a, b, c, d, e].forEach((l) => { byId[l.id] = l; });
  same('leads may be a map of id to lead (what the Call Center holds)', ids(R.list(byId, opts())), ['d', 'c', 'b', 'e', 'a']);
  same('the same lead twice is listed once', [ids(R.list([a, a, Object.assign({}, a)], opts())), R.list([a, a], opts()).total], [['a'], 1]);
  const oddIds = ['constructor', '__proto__', 'toString', 'hasOwnProperty'];
  same('an id that is also a name every object has (constructor, __proto__, toString) is just an id',
    [ids(R.list(oddIds.map((id) => q(id, 30)), opts())).sort(), R.list(oddIds.map((id) => q(id, 30)), opts({ calls: [row({ leadId: 'constructor', startedAtMs: ago(2) })] })).rows.map((r) => r.lead.id).sort()],
    [['__proto__', 'constructor', 'hasOwnProperty', 'toString'], ['__proto__', 'hasOwnProperty', 'toString']]);
  same('nothing, or things that are not leads, give an empty queue and never throw',
    [undefined, null, 'x', 5, [], {}, [null, undefined, 5, 'x', {}, []]].map((l) => quiet(() => JSON.stringify(R.list(l, opts())))), [1, 2, 3, 4, 5, 6, 7].map(() => '{"rows":[],"total":0,"held":0}'));
  same('no usable clock or no options: an empty queue', [quiet(() => R.list([a], opts({ nowMs: NaN })).total), quiet(() => R.list([a]).total), quiet(() => R.list([a], null).total)], [0, 0, 0]);
  ok('each call returns its own answer', R.list([a], opts()) !== R.list([a], opts()) && R.list([a], opts()).rows !== R.list([a], opts()).rows && R.list([a], opts()).rows[0] !== R.list([a], opts()).rows[0]);
  const scribbled = [R.list([], opts()), R.list(null, opts()), R.list([a], opts({ nowMs: NaN }))];
  scribbled.forEach((out) => { out.rows.push('mine'); out.total = 9; out.held = 9; });
  same('...an empty answer too: writing on one changes no later one', [R.list([], opts()), R.list(null, opts()), R.list([a], opts({ nowMs: NaN })), R.list(undefined)].map((out) => JSON.stringify(out)), [1, 2, 3, 4].map(() => '{"rows":[],"total":0,"held":0}'));

  // two tenants, one set of leads
  const three = [q('t10', 10), q('t25', 25), q('t50', 50)];
  const tenant = (profile) => ids(R.list(three, opts({ days: R.config(profile).days })));
  same('two tenants with different settings get different lists from the same leads', [tenant({ reengage: { days: 21 } }), tenant({ reengage: { days: 45 } }), tenant({ reengage: { days: 7 } }), tenant({ reengage: { days: '45' } }), tenant(undefined)],
    [['t25', 't50'], ['t50'], ['t10', 't25', 't50'], ['t25', 't50'], ['t25', 't50']]);
  const edge = [{ id: 'edge', stage: 'inspected', _stageRole: 'active', lastContactedAt: Date.parse('2026-11-19T05:30:00Z') }];
  const readAt = Date.parse('2026-12-10T06:30:00Z');
  same('...and each tenant\'s own zone: the same lead at the same instant is 22 days quiet in Chicago, 21 in Eastern',
    [R.list(edge, { nowMs: readAt, tz: CHI, days: 22 }).total, R.list(edge, { nowMs: readAt, tz: NY, days: 22 }).total, R.list(edge, { nowMs: readAt, tz: CHI, days: 22 }).rows[0].quietDays, R.list(edge, { nowMs: readAt, days: 21 }).rows[0].quietDays], [1, 0, 22, 21]);

  // never on both lists: the real Next steps rules as hasStep
  const hasStep = (l) => NS.forPerson(l, [], NOW, TODAY) != null;
  const mix = [
    q('insp', 30),                                                                                     // inspected: no rule claims it
    q('est', 30, { stage: 'estimate_sent_cash', _stageKey: 'estimate_sent_cash', stageStartedAt: stamp(ago(45)) }),   // estimate out, no contact since: Next steps has it
    q('newOld', 40, { stage: 'new', _stageKey: 'new', _stageRole: 'new', lastContactedAt: null, createdAt: stamp(ago(40)), stageStartedAt: stamp(ago(40)) }),   // too old for the new-lead rule
    q('newYoung', 25, { stage: 'new', _stageKey: 'new', _stageRole: 'new', lastContactedAt: null, createdAt: stamp(ago(25)), stageStartedAt: stamp(ago(25)) }), // still the new-lead rule's
    q('storm', 30, { hailHit: { at: stamp(ago(2)), sizeInches: 1.25 } }),                               // a storm report: Next steps has it
    q('pay', 30, { stage: 'collections', _stageKey: 'collections', _stageRole: 'won' }),                // not open
  ];
  const both = R.list(mix, opts({ hasStep: hasStep }));
  same('with the real Next steps rules as hasStep, a lead is never on both lists', [ids(both).sort(), both.rows.every((r) => NS.forPerson(r.lead, [], NOW, TODAY) === null), ['est', 'newYoung', 'storm'].every((id) => NS.forPerson(mix.find((l) => l.id === id), [], NOW, TODAY) !== null)], [['insp', 'newOld'], true, true]);
  same('...the never-contacted one reads as added, 40 days', both.rows.filter((r) => r.lead.id === 'newOld').map((r) => [r.quietDays, r.touch.kind]), [[40, 'added']]);

  const askedAbout = [];
  R.list([q('cand', 30), q('closed', 30, { _stageRole: 'lost' }), q('fresh', 3), q('planned', 30, { followUp: '2026-12-20' }), q('noChange', 30, { userId: 'someone-else' }), q('dncQuiet', 30, { dnc: true })],
    opts({ hasStep: (l) => { askedAbout.push(l.id); return false; }, canChange: (l) => l.userId !== 'someone-else' }));
  same('hasStep (the costly one) is asked last: once per lead that passed every cheaper rule, never about the rest', askedAbout.slice().sort(), ['cand', 'dncQuiet']);

  // One crowd, every public function: they must tell one story.
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const crowd = [], crowdCalls = [];
  for (let i = 0; i < 600; i++) {
    const l = { id: 'r' + String(i).padStart(3, '0'), firstName: pick(['Dana', 'Pat', 'Zed']), lastName: 'Lee', address: i + ' Oak Ave',
      stage: pick(['new', 'inspected', 'inspected', 'estimate_sent_cash', 'contract_signed']), _stageRole: pick(['new', 'active', 'active', 'active', 'active', 'won', 'lost', 'job']) };
    if (rnd() < 0.9) l.createdAt = stamp(ago(20 + Math.floor(rnd() * 200)));
    if (rnd() < 0.7) l.lastContactedAt = stamp(NOW - Math.floor(rnd() * 70 * DAY));
    if (rnd() < 0.3) l.lastInboundAt = stamp(NOW - Math.floor(rnd() * 70 * DAY));
    if (rnd() < 0.2) l.stageStartedAt = stamp(NOW - Math.floor(rnd() * 70 * DAY));
    if (rnd() < 0.15) l.followUp = pick(['2026-12-01', '2026-12-10', '2026-12-24', 'soon']);
    if (rnd() < 0.1) l.snoozedUntil = stamp(NOW + (rnd() < 0.5 ? DAY : -DAY));
    if (rnd() < 0.1) l.nextStepHold = { action: pick(['*', 'call_back', 're_engage']), untilMs: NOW + (rnd() < 0.5 ? DAY : -DAY), kind: 'skip' };
    if (rnd() < 0.15) l.doNotContact = true;
    if (rnd() < 0.05) l.deleted = true;
    crowd.push(l);
    if (rnd() < 0.2) crowdCalls.push(row({ id: 'k' + i, leadId: l.id, channel: pick(['call', 'text']), startedAtMs: NOW - Math.floor(rnd() * 50 * DAY) }));
  }
  const story = (o, searched) => {
    const out = R.list(crowd, o), wrong = [];
    const plain = Object.assign({}, o, { q: '' });
    const pool = crowd.filter((l) => !searched || l.firstName === searched);
    const inCount = pool.filter((l) => R.eligible(l, plain)).length;
    const heldCount = pool.filter((l) => l.doNotContact && R.eligible(Object.assign({}, l, { doNotContact: false }), plain)).length;
    if (inCount !== out.total) wrong.push('total is ' + out.total + ', eligible() counts ' + inCount);
    if (heldCount !== out.held) wrong.push('held is ' + out.held + ', but ' + heldCount + ' would be in with Do Not Contact cleared');
    if (out.rows.length !== Math.min(25, out.total)) wrong.push(out.rows.length + ' rows for a total of ' + out.total);
    out.rows.forEach((r, i) => {
      if (!R.eligible(r.lead, plain)) wrong.push(r.lead.id + ' is listed, eligible() says no');
      if (r.quietDays !== R.quietDays(r.lead, o.calls, o.nowMs, o.tz)) wrong.push(r.lead.id + ' days differ from quietDays()');
      if (JSON.stringify(r.touch) !== JSON.stringify(R.lastTouch(r.lead, o.calls, o.nowMs))) wrong.push(r.lead.id + ' touch differs from lastTouch()');
      if (r.quietDays < o.days) wrong.push(r.lead.id + ' is not quiet long enough');
      if (i && out.rows[i - 1].quietDays > r.quietDays) wrong.push(r.lead.id + ' is out of order');
    });
    return { total: out.total, held: out.held, wrong: wrong.slice(0, 5) };
  };
  const stories = [story(opts({ calls: crowdCalls })), story(opts({ calls: crowdCalls, tz: CHI, days: 45 })), story(opts({ calls: crowdCalls, days: 7, q: ' ZED ' }), 'Zed')];
  ok('600 random leads read by three tenants: list(), eligible(), quietDays() and lastTouch() tell one story', stories.every((s) => s.wrong.length === 0 && s.total > 0 && s.held > 0) && stories[0].total > 25 && stories[1].total < stories[0].total, stories);

  const frozen = deepFreeze({ leads: [q('f1', 30), q('f2', 22, { doNotContact: true }), q('f3', 5)], o: { nowMs: NOW, todayYmd: TODAY, tz: NY, days: 21, calls: [row({ leadId: 'f3' })], q: '' } });
  same('frozen leads, calls and options are fine: the queue never writes to what it is given', quiet(() => { const out = R.list(frozen.leads, frozen.o); return [ids(out), out.total, out.held]; }), [['f1'], 1, 1]);
  const wl = watched(Object.assign(q('w1', 30), { updatedAt: stamp(ago(1)), lastActivityAt: stamp(ago(1)), hailHit: { at: stamp(ago(1)), sizeInches: 2 }, lastPortalOpenAt: stamp(ago(1)) }));
  const outW = R.list([wl.proxy], opts({ q: 'dana' }));
  ok('the queue never looks at updatedAt, lastActivityAt, hailHit or a portal open', outW.total === 1 && ['updatedAt', 'lastActivityAt', 'hailHit', 'lastPortalOpenAt'].every((k) => !wl.seen.has(k)), [...wl.seen]);
}

// ════════════════════════════════════════════════════════════════════════════
T.section('8. The hold for Done / Not this: holdFor(kind, nowMs)');
{
  same('done = 7 days, as { action, untilMs, kind }', JSON.stringify(R.holdFor('done', NOW)), JSON.stringify({ action: 're_engage', untilMs: NOW + 7 * DAY, kind: 'done' }));
  same('skip = 30 days', JSON.stringify(R.holdFor('skip', NOW)), JSON.stringify({ action: 're_engage', untilMs: NOW + 30 * DAY, kind: 'skip' }));
  same('anything else is no hold', ['snooze', 'later', 'DONE', '', undefined, null, 7, 'constructor', '__proto__', 'toString', 'hasOwnProperty'].map((k) => quiet(() => R.holdFor(k, NOW))), [null, null, null, null, null, null, null, null, null, null, null]);
  same('no usable clock is no hold', [undefined, null, NaN, 0, 'now'].map((n) => R.holdFor('done', n)), [null, null, null, null, null]);
  same('the lengths are the Next steps tab\'s own', [R.HOLD_DAYS.done, R.HOLD_DAYS.skip, R.HOLD_ACTION], [NS.HOLD_DAYS.done, NS.HOLD_DAYS.skip, 're_engage']);
  const stepActions = Object.keys(NS.ACTIONS);
  ok('re_engage is not a Next steps action (so its hold is nobody else\'s)', stepActions.length > 0 && !stepActions.includes(R.HOLD_ACTION));
  const heldLead = { id: 'L1', stage: 'collections', nextStepHold: R.holdFor('skip', NOW) };
  ok('a re_engage hold never hides a real next step: Next steps\' own held() ignores it for every action', stepActions.every((k) => NS.held(heldLead, k, NOW) === false));
  same('...and the lead keeps its step', (NS.forPerson(heldLead, [], NOW, TODAY) || {}).action, 'collect_payment');
  ok('each call returns a fresh hold', R.holdFor('done', NOW) !== R.holdFor('done', NOW));
  same('the exported lengths cannot be changed by a caller', quiet(() => { try { R.HOLD_DAYS.done = 0; } catch (_) { /* frozen */ } return R.holdFor('done', NOW).untilMs - NOW; }), 7 * DAY);
}

// ════════════════════════════════════════════════════════════════════════════
T.section('9. The row\'s source: sourceLabel(lead, o)');
{
  const real = { labelOf: Fixer.labelOf, normalize: Numbers.normalizeSource };
  same('a confirmed source reads as its label (the Lead Source Fixer\'s own)', R.sourceLabel({ confirmedSource: 'thumbtack_paid', source: 'Thumbtack' }, real), 'Thumbtack (paid lead)');
  same('...with no label function, the code is made readable', [R.sourceLabel({ confirmedSource: 'thumbtack_paid' }), R.sourceLabel({ confirmedSource: 'google' }), R.sourceLabel({ confirmedSource: 'manufacturer_locator' }, {})], ['Thumbtack paid', 'Google', 'Manufacturer locator']);
  same('...a code the label function has never seen still reads well and never throws', [quiet(() => R.sourceLabel({ confirmedSource: 'angi_leads' }, real)), quiet(() => R.sourceLabel({ confirmedSource: 'home-show_2027' }, real))], ['Angi leads', 'Home show 2027']);
  same('...a label function that throws or answers nothing falls back to the readable code', [R.sourceLabel({ confirmedSource: 'yelp' }, { labelOf: () => { throw new Error('not loaded'); } }), R.sourceLabel({ confirmedSource: 'yelp' }, { labelOf: () => '' }), R.sourceLabel({ confirmedSource: 'yelp' }, { labelOf: () => null })], ['Yelp', 'Yelp', 'Yelp']);
  same('only the intake value: it is shown as not confirmed', [R.sourceLabel({ source: 'Google Ads' }), R.sourceLabel({ source: '  Door   Knock ' })], ['Google Ads (not confirmed)', 'Door Knock (not confirmed)']);
  same('...through the caller\'s normaliser when there is one (every website form is "Website")', [R.sourceLabel({ source: 'Website - contact form' }, real), R.sourceLabel({ source: 'Yelp' }, { normalize: () => { throw new Error('not loaded'); } })], ['Website (not confirmed)', 'Yelp (not confirmed)']);
  same('no source at all', [R.sourceLabel({}), R.sourceLabel({ source: '' }, real), R.sourceLabel({ source: null }, real), R.sourceLabel({ source: 'Unknown' }), R.sourceLabel({ source: 42 }), R.sourceLabel({ source: { a: 1 } }), quiet(() => R.sourceLabel(null)), quiet(() => R.sourceLabel(undefined, null))],
    [1, 2, 3, 4, 5, 6, 7, 8].map(() => 'Source not confirmed'));
  same('"unconfirmed" / "unlinked" (the fixer\'s own not-yet words) are not a confirmed source', [R.sourceLabel({ confirmedSource: 'unconfirmed', source: 'Yelp' }, real), R.sourceLabel({ confirmedSource: 'unlinked' }, real), R.sourceLabel({ confirmedSource: '' , source: 'Yelp' }), R.sourceLabel({ confirmedSource: 5, source: 'Yelp' })],
    ['Other (not confirmed)', 'Source not confirmed', 'Yelp (not confirmed)', 'Yelp (not confirmed)']);
  ok('a very long intake value is cut to one short line', R.sourceLabel({ source: 'x'.repeat(500) + '\n\nmore' }).length <= 40 + ' (not confirmed)'.length && !/\n/.test(R.sourceLabel({ source: 'a\nb' })));
  const cutLabels = [R.sourceLabel({ confirmedSource: 'a'.repeat(59) + EMOJI + 'x' }), R.sourceLabel({ source: 'b'.repeat(39) + EMOJI + 'x' }),
    R.sourceLabel({ confirmedSource: 'google' }, { labelOf: () => 'L'.repeat(59) + EMOJI + 'x' }), R.sourceLabel({ source: 'x' }, { normalize: () => 'n'.repeat(39) + EMOJI + 'x' })];
  same('...a cut that lands inside an emoji stops before it, never half way through', cutLabels, ['A' + 'a'.repeat(58), 'b'.repeat(39) + ' (not confirmed)', 'L'.repeat(59), 'n'.repeat(39) + ' (not confirmed)']);
  same('...so the label can always be put in a link, and a whole emoji that fits is kept', [cutLabels.map(linkable), R.sourceLabel({ source: 'Yard sign ' + EMOJI })], [[true, true, true, true], 'Yard sign ' + EMOJI + ' (not confirmed)']);
  const intakeOnly = deepFreeze({ id: 'L1', source: 'Google Ads' });
  same('the intake value is never copied into confirmedSource (the lead is only read)', [quiet(() => R.sourceLabel(intakeOnly, real)), 'confirmedSource' in intakeOnly], ['Google Ads (not confirmed)', false]);
}

// ════════════════════════════════════════════════════════════════════════════
T.section('10. The three value-touch drafts: drafts(lead, ctx)');
const STOP = ' Reply STOP to opt out.';
const NEVER_SAY = /\bcheck(ing|ed)? in\b|touch(ing)? base|circling back|following up/i;
const NEVER_WORDS = ['free', 'insurance', 'claim', 'deductible', 'licensed', 'guarantee', 'discount', '$', 'http', 'www.'];
const NBD_ONLY = ['No Big Deal', 'Joe', '(859)', 'nobigdealwithjoedeal'];
const SEASON_AT = { winter: NOW, spring: Date.parse('2027-04-15T16:00:00Z'), summer: Date.parse('2026-07-15T16:00:00Z'), fall: Date.parse('2026-10-15T16:00:00Z') };
/** Every wording rule a draft must pass, as a list of what it breaks. */
function wordingProblems(text) {
  const out = [];
  if (NEVER_SAY.test(text)) out.push('a "just checking in" phrase');
  NEVER_WORDS.forEach((wd) => { if (text.toLowerCase().indexOf(wd) !== -1) out.push('the word "' + wd + '"'); });
  Scan.scanSource(text, { keepComments: true }).forEach((h) => out.push('template scan: ' + h.id));
  Claim.scanText(text).forEach((h) => out.push('claim wording: ' + h.rule));
  if (/undefined|null|NaN|\[object/.test(text)) out.push('a value that was never filled');
  if (/ {2}|\.\.|\s[.,!?]|[\r\n\t]|\u2014/.test(text)) out.push('untidy spacing or punctuation');
  return out;
}
{
  const dana = { id: 'L1', firstName: 'Dana', lastName: 'Smith' };
  const acme = { company: 'Acme Roofing', rep: 'Sam', nowMs: NOW, tz: NY };
  const three = R.drafts(dana, acme);
  same('three drafts, in this order', three.map((x) => x.id), ['project', 'review', 'season']);
  same('each is { id, label, hint, text, subject, call }', three.map((x) => Object.keys(x).sort().join()), ['call,hint,id,label,subject,text', 'call,hint,id,label,subject,text', 'call,hint,id,label,subject,text']);
  same('labels', three.map((x) => x.label), ['Project photo', 'Testimonial', 'Seasonal check']);
  same('hints (the seasonal one needs none)', three.map((x) => x.hint), ['Attach the photo in Messages. Use one that the homeowner said you could share.', 'Paste a real review from a customer with a similar job.', '']);
  same('the exact words for a named tenant: project',
    three[0].text, 'Hi Dana, this is Sam with Acme Roofing. We just finished [what the job was] on [street or neighborhood], not far from you. Sending a photo of how it turned out in case it helps you picture yours. Happy to answer any questions. Reply STOP to opt out.');
  same('the exact words for a named tenant: review',
    three[1].text, 'Hi Dana, this is Sam with Acme Roofing. A homeowner in [their town] with a project like yours sent us this after we finished: "[paste their review]". If it would help to hear how their job went, just ask. Reply STOP to opt out.');
  same('the exact words for a named tenant: season (December is winter)',
    three[2].text, 'Hi Dana, this is Sam with Acme Roofing. Winter weather is hard on a roof, and small problems are easier to fix before they turn into leaks. If you would like yours looked at, I can come by. What day works for you? Reply STOP to opt out.');
  same('subjects', three.map((x) => x.subject), ['A job we just finished near you', 'What a neighbor said about their project', 'Your roof this winter']);
  // (final review wave) What the rep says on a call is not the written draft read aloud: nothing can be sent from a call, so a line
  // that promises a photo, or asks the rep to paste a review, makes no sense there.
  same('the exact words for a call: project',
    three[0].call, 'Hi Dana, this is Sam with Acme Roofing. We just finished [what the job was] on [street or neighborhood], not far from you. I can show you how it turned out if that would help you picture yours. Happy to answer any questions.');
  same('the exact words for a call: review',
    three[1].call, 'Hi Dana, this is Sam with Acme Roofing. A homeowner in [their town] with a project like yours told us [what they said about their job]. If it would help to hear how their job went, just ask.');
  same('the exact words for a call: season is the written draft without its STOP line', three[2].call, R.emailBody(three[2].text));
  same('a call has no STOP line, promises nothing to be sent, and asks for nothing to be pasted',
    three.map((x) => [String(x.call).indexOf('STOP') === -1, /\b(sending|sent you|attach|paste|this after we finished)\b|photo of/i.test(String(x.call)), /^Hi Dana, this is Sam with Acme Roofing\. /.test(String(x.call))]), [[true, false, true], [true, false, true], [true, false, true]]);
  same('the STOP line is exported, and every text ends with it', [R.STOP_LINE, three.every((x) => x.text.endsWith(STOP))], ['Reply STOP to opt out.', true]);

  const seasonText = (when, tz) => R.drafts(dana, { company: 'Acme Roofing', rep: 'Sam', nowMs: when, tz: tz || NY })[2];
  same('the seasonal line for each season',
    ['winter', 'spring', 'summer', 'fall'].map((s) => seasonText(SEASON_AT[s]).text.replace('Hi Dana, this is Sam with Acme Roofing. ', '').replace(' If you would like yours looked at, I can come by. What day works for you?' + STOP, '')),
    ['Winter weather is hard on a roof, and small problems are easier to fix before they turn into leaks.', 'Spring is a good time to look a roof over after the winter and ahead of storm season.',
      'Summer is the easiest time of year to get roof work scheduled and finished.', 'Fall is the last easy window to get a roof and gutters ready before winter.']);
  same('...and its subject', ['winter', 'spring', 'summer', 'fall'].map((s) => seasonText(SEASON_AT[s]).subject), ['Your roof this winter', 'Your roof this spring', 'Your roof this summer', 'Your roof this fall']);
  same('season(): December to February is winter, then three months each', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => R.season(Date.UTC(2026, m - 1, 15, 17), NY)),
    ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'fall', 'fall', 'fall', 'winter']);
  same('the season flips at the tenant zone\'s midnight: 2026-12-01T04:59:59Z is still fall in Eastern, 05:00:00Z is winter',
    [R.season(Date.parse('2026-12-01T04:59:59Z'), NY), R.season(Date.parse('2026-12-01T05:00:00Z'), NY)], ['fall', 'winter']);
  same('...for a Chicago tenant an hour later: 05:30Z is still fall there, 06:00Z is winter', [R.season(Date.parse('2026-12-01T05:30:00Z'), CHI), R.season(Date.parse('2026-12-01T05:30:00Z'), NY), R.season(Date.parse('2026-12-01T06:00:00Z'), CHI)], ['fall', 'winter', 'winter']);
  same('...the other three flips (Eastern)', ['2027-03-01T04:59:59Z', '2027-03-01T05:00:00Z', '2026-06-01T03:59:59Z', '2026-06-01T04:00:00Z', '2026-09-01T03:59:59Z', '2026-09-01T04:00:00Z'].map((iso) => R.season(Date.parse(iso), NY)),
    ['winter', 'spring', 'spring', 'summer', 'summer', 'fall']);
  same('...and the draft follows it (text and subject)', [seasonText(Date.parse('2026-12-01T04:59:59Z')).subject, seasonText(Date.parse('2026-12-01T05:00:00Z')).subject, seasonText(Date.parse('2026-12-01T05:30:00Z'), CHI).subject, /^Hi Dana, this is Sam with Acme Roofing\. Fall is /.test(seasonText(Date.parse('2026-12-01T05:30:00Z'), CHI).text)],
    ['Your roof this fall', 'Your roof this winter', 'Your roof this fall', true]);
  same('...no zone given reads as Eastern; the device\'s zone never matters', [R.season(Date.parse('2026-12-01T04:59:59Z')), underZone('Pacific/Auckland', () => R.season(Date.parse('2026-12-01T04:59:59Z'), NY)), underZone('Pacific/Auckland', () => seasonText(Date.parse('2026-12-01T04:59:59Z')).subject)], ['fall', 'fall', 'Your roof this fall']);
  const noClock = [undefined, null, NaN, 0, 'now'].map((n) => R.drafts(dana, { company: 'Acme Roofing', rep: 'Sam', nowMs: n, tz: NY })[2]);
  same('with no usable clock the seasonal draft names no season (it never guesses one)', [noClock.map((x) => x.subject), noClock.map((x) => x.text).filter((t, i, arr) => arr.indexOf(t) === i), [undefined, NaN, 'now'].map((n) => R.season(n, NY))],
    [['Your roof', 'Your roof', 'Your roof', 'Your roof', 'Your roof'], ['Hi Dana, this is Sam with Acme Roofing. If you would like your roof looked at, I can come by. What day works for you? Reply STOP to opt out.'], ['', '', '']]);

  // greeting and intro
  const intro = (l, ctx) => R.drafts(l, Object.assign({ nowMs: NOW, tz: NY }, ctx))[2].text.split(' Winter weather')[0];
  same('greeting and intro: name and rep and company; no rep; no company; neither',
    [intro(dana, { company: 'Acme Roofing', rep: 'Sam' }), intro(dana, { company: 'Acme Roofing' }), intro(dana, { rep: 'Sam' }), intro(dana, {})],
    ['Hi Dana, this is Sam with Acme Roofing.', 'Hi Dana, this is Acme Roofing.', 'Hi Dana, this is Sam with our team.', 'Hi Dana, this is our team.']);
  same('...no first name: "Hi,"', [{ id: 'L1' }, { id: 'L1', firstName: '' }, { id: 'L1', firstName: '   ' }, { id: 'L1', firstName: null }, { id: 'L1', firstName: 42 }, { id: 'L1', firstName: '?' }, { id: 'L1', firstName: '123' }, null, undefined].map((l) => quiet(() => intro(l, { company: 'Acme Roofing', rep: 'Sam' }))),
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map(() => 'Hi, this is Sam with Acme Roofing.'));
  same('...the first word of the first name, as the other drafts in the CRM do', [intro({ firstName: '  Mary Ann ' }, { company: 'Acme Roofing' }), intro({ firstName: 'José' }, { company: 'Acme Roofing' }), intro({ firstName: "O'Brien-Smith" }, { company: 'Acme Roofing' })],
    ['Hi Mary, this is Acme Roofing.', 'Hi José, this is Acme Roofing.', "Hi O'Brien-Smith, this is Acme Roofing."]);
  same('...only firstName is used for the greeting (never a guess from another field)', intro({ name: 'Dana Smith', lastName: 'Smith', customerName: 'Dana', address: '12 Elm St' }, { company: 'Acme Roofing' }), 'Hi, this is Acme Roofing.');
  // The first-name box takes whatever a lead typed. Only what reads as a name goes into a customer message.
  const TRIPS_WORDING = ['http://bit.ly/abc', 'www.spam.example', '$$$FREE$$$', '$500', 'Insurance', 'Claims', 'claim', 'guarantee', 'Guaranteed.', 'Free', 'DISCOUNT', 'Licensed', 'Deductible', 'http'];
  const NOT_A_NAME = ['bit.ly/x', 'click.here', 'a@b.co', 'www', '<b>Dana</b>', 'Dana&Co', '100%', 'Dana:', 'Dana,', 'Dana/Sam', 'x=1', 'Dana2', '2Pac', 'Dana—Smith', '-Dana', '(Dana)', 'Dana#1', 'Dana_Smith', '"Dana"'];
  // What an import or a script leaves in the box when it had no name to put there (final review, 2026-12-11).
  const LEFTOVER = ['undefined', 'UNDEFINED', 'null', 'NaN', 'None', 'Unknown', 'In-house', 'Inhouse'];
  const NOT_NAMES = TRIPS_WORDING.concat(NOT_A_NAME, LEFTOVER);
  same('...a first name that is a link, an address, a price or a word the drafts never say is left out: "Hi,"',
    NOT_NAMES.map((n) => quiet(() => intro({ id: 'L1', firstName: n }, { company: 'Acme Roofing', rep: 'Sam' }))),
    NOT_NAMES.map(() => 'Hi, this is Sam with Acme Roofing.'));
  const nameProblems = [];
  NOT_NAMES.forEach((n) => R.drafts({ id: 'L1', firstName: n }, { company: 'Acme Roofing', rep: 'Sam', nowMs: NOW, tz: NY }).forEach((dr) => {
    wordingProblems(dr.text).concat(wordingProblems(dr.subject), wordingProblems(R.emailBody(dr.text))).forEach((p) => nameProblems.push(n + ' / ' + dr.id + ': ' + p));
  }));
  ok('...so every draft, subject and email form built from them passes every wording rule', nameProblems.length === 0, nameProblems.slice(0, 6));
  same('...only the first word counts: a name followed by a link keeps the name, a link followed by a name keeps nothing',
    [intro({ firstName: 'Dana http://bit.ly/abc' }, { company: 'Acme Roofing' }), intro({ firstName: 'http://bit.ly/abc Dana' }, { company: 'Acme Roofing' }), intro({ firstName: 'Free Dana' }, { company: 'Acme Roofing' })],
    ['Hi Dana, this is Acme Roofing.', 'Hi, this is Acme Roofing.', 'Hi, this is Acme Roofing.']);
  const REAL_NAMES = ['Dana', "O'Brien-Smith", 'Mary-Jo', 'José', 'Zoë', 'Renée', 'D’Angelo', 'J.', 'Ann', 'Claire', 'Freeman', '王芳', 'Дмитрий', 'Nguyễn', 'Nan', 'Nolan', 'Noelle', 'Una'];
  same('...real names (accents, hyphens, apostrophes, initials, other alphabets) are left as they were; only whole banned words are refused, so "Freeman" stays (and "Nan" is a name; only the exact "NaN" is not)',
    REAL_NAMES.map((n) => intro({ firstName: n }, { company: 'Acme Roofing' })),
    REAL_NAMES.map((n) => 'Hi ' + n + ', this is Acme Roofing.'));
  // each detector above must be able to fire, or the table proves nothing
  same('control: put straight into a greeting, each link, price and banned word breaks a wording rule (so the check above can fail)',
    TRIPS_WORDING.map((n) => wordingProblems('Hi ' + n + ', this is Sam with Acme Roofing.').length > 0), TRIPS_WORDING.map(() => true));
  same('...a company name that ends in a period is not given a second one', [intro(dana, { company: 'Acme Roofing Inc.', rep: 'Sam' }), intro(dana, { company: 'Roofs R Us!' })], ['Hi Dana, this is Sam with Acme Roofing Inc.', 'Hi Dana, this is Roofs R Us!']);
  same('...an empty, blank or non-text company or rep is treated as not given', [intro(dana, { company: '   ', rep: '  ' }), intro(dana, { company: null, rep: null }), intro(dana, { company: 42, rep: {} }), quiet(() => R.drafts(dana)[0].text.slice(0, 26)), quiet(() => R.drafts(dana, null)[0].text.slice(0, 26))],
    ['Hi Dana, this is our team.', 'Hi Dana, this is our team.', 'Hi Dana, this is our team.', 'Hi Dana, this is our team.', 'Hi Dana, this is our team.']);

  // placeholders
  const marks = (t) => t.match(/\[[^\]]*\]/g) || [];
  same('the facts only the rep knows are bracketed parts to fill in; the seasonal draft has none', three.map((x) => marks(x.text)), [['[what the job was]', '[street or neighborhood]'], ['[their town]', '[paste their review]'], []]);
  same('hasPlaceholder', [R.hasPlaceholder(three[0].text), R.hasPlaceholder(three[1].text), R.hasPlaceholder(three[2].text), R.hasPlaceholder(three[0].text.replace('[what the job was]', 'a roof replacement').replace('[street or neighborhood]', 'Elm Street')),
    R.hasPlaceholder('Still [one] left'), R.hasPlaceholder('Empty [] counts'), R.hasPlaceholder('No brackets here'), R.hasPlaceholder(''), R.hasPlaceholder(null), R.hasPlaceholder(undefined)],
    [true, true, false, false, true, true, false, false, false, false]);
  const bracketed = R.drafts({ firstName: '[Dana]' }, { company: 'Acme [KY] Roofing', rep: '[Sam]', nowMs: NOW, tz: NY });
  same('a square bracket inside a name can never pass for a part to fill in', [R.hasPlaceholder(bracketed[2].text), bracketed[2].text.slice(0, 43), marks(bracketed[0].text)], [false, 'Hi Dana, this is Sam with Acme KY Roofing. ', ['[what the job was]', '[street or neighborhood]']]);

  // emailBody
  same('emailBody: the text without the SMS-only STOP sentence', three.map((x) => R.emailBody(x.text) + STOP === x.text && R.emailBody(x.text).indexOf('STOP') === -1), [true, true, true]);
  same('...however the rep left it (no period, other case, spaces or a new line after, text added behind it)',
    [R.emailBody('See you then. Reply STOP to opt out'), R.emailBody('See you then. reply stop to opt out.  \n'), R.emailBody('See you then.\nReply STOP to opt out.'), R.emailBody('See you then. Reply STOP to opt out. Thanks, Sam')],
    ['See you then.', 'See you then.', 'See you then.', 'See you then. Thanks, Sam']);
  same('...text with no STOP sentence is left alone, line breaks included; nothing is an empty body', [R.emailBody('  Line one.\n\nLine two.  '), R.emailBody('Please stop by on Monday.'), R.emailBody(''), R.emailBody(null), R.emailBody(undefined)], ['Line one.\n\nLine two.', 'Please stop by on Monday.', '', '', '']);

  // every season x four tenant shapes x with / without first name x with / without rep
  const TENANTS = [
    { tag: 'the platform tenant', company: 'No Big Deal Home Solutions', rep: 'Joe', nbd: true },
    { tag: 'a named tenant', company: 'Acme Roofing', rep: 'Sam' },
    { tag: 'an unnamed tenant', company: '', rep: 'Sam' },
    { tag: 'a brand that has not loaded', company: undefined, rep: 'Sam' },
  ];
  const broken = [];
  const texts = [];
  for (const s of Object.keys(SEASON_AT)) for (const t of TENANTS) for (const first of ['Dana', '']) for (const rep of [t.rep, '']) {
    const ctx = t.company === undefined ? { nowMs: SEASON_AT[s], tz: NY } : { company: t.company, nowMs: SEASON_AT[s], tz: NY };
    if (rep) ctx.rep = rep;
    for (const dr of R.drafts(first ? { id: 'L1', firstName: first } : { id: 'L1' }, ctx)) {
      const where = [s, t.tag, first || 'no name', rep || 'no rep', dr.id].join(' / ');
      const bad = wordingProblems(dr.text).concat(wordingProblems(dr.subject).map((b) => 'subject: ' + b)).concat(wordingProblems(R.emailBody(dr.text)).map((b) => 'email: ' + b)).concat(wordingProblems(String(dr.call)).map((b) => 'call: ' + b));
      if (!dr.text.endsWith(STOP)) bad.push('no STOP line');
      if (dr.text.length > 600) bad.push('longer than 600');
      if (dr.text.indexOf(first ? 'Hi ' + first + ', this is ' : 'Hi, this is ') !== 0) bad.push('greeting');
      if (dr.text.indexOf('this is ' + (rep ? rep + ' with ' : '') + (t.company || 'our team') + '. ') === -1) bad.push('intro');
      if (!t.nbd) NBD_ONLY.forEach((n) => { if ((dr.text + ' ' + dr.subject).toLowerCase().indexOf(n.toLowerCase()) !== -1) bad.push('names NBD: ' + n); });
      if (marks(dr.text).length !== (dr.id === 'season' ? 0 : 2)) bad.push('placeholders');
      if (typeof dr.call !== 'string' || dr.call.length > 600 || dr.call.indexOf('STOP') !== -1 || marks(dr.call).length !== (dr.id === 'season' ? 0 : 2)) bad.push('call words');
      if (typeof dr.call === 'string' && dr.call.indexOf(first ? 'Hi ' + first + ', this is ' : 'Hi, this is ') !== 0) bad.push('call greeting');
      if (!t.nbd && typeof dr.call === 'string') NBD_ONLY.forEach((n) => { if (dr.call.toLowerCase().indexOf(n.toLowerCase()) !== -1) bad.push('call names NBD: ' + n); });
      if (!dr.subject || dr.subject.length > 60 || R.hasPlaceholder(dr.subject)) bad.push('subject');
      if (dr.id === 'season' && dr.subject !== 'Your roof this ' + s) bad.push('season subject');
      if (bad.length) broken.push(where + ': ' + bad.join(', '));
      texts.push(dr.text);
    }
  }
  ok('192 drafts (4 seasons x 4 tenant shapes x with / without a first name x with / without a rep x 3 drafts) pass every wording rule', texts.length === 192 && broken.length === 0, broken.slice(0, 6));
  // 48 = 4 seasons x 2 x 2 x 3 drafts: every one of the platform tenant's own, and not one of the other three tenants'
  same('...the platform tenant\'s own drafts say the name it gave, and only those 48 do', [texts.filter((t) => /No Big Deal|Joe/.test(t)).length, texts.filter((t) => t.indexOf('this is Joe with No Big Deal Home Solutions. ') !== -1).length, texts.filter((t) => t.indexOf(', this is No Big Deal Home Solutions. ') !== -1).length], [48, 24, 24]);
  same('...an unnamed tenant and a brand that has not loaded both read "our team"', [R.drafts(dana, { company: '', rep: 'Sam', nowMs: NOW, tz: NY })[0].text.slice(0, 35), R.drafts(dana, { rep: 'Sam', nowMs: NOW, tz: NY })[0].text.slice(0, 35)], ['Hi Dana, this is Sam with our team.', 'Hi Dana, this is Sam with our team.']);
  // each detector above must be able to fire, or the table proves nothing
  same('control: the phrase rule sees each banned phrase, and the spec\'s trap "roof check in spring"', ['Hi Dana, just checking in on your roof.', 'I wanted to check in.', 'Just touching base.', 'Circling back on this.', 'Following up on my last note.', 'A roof check in spring is smart.'].map((t) => wordingProblems(t).length > 0), [true, true, true, true, true, true]);
  same('control: the word rule sees each banned word', NEVER_WORDS.map((wd) => wordingProblems('Ask about our ' + wd + ' offer today').some((p) => p.indexOf('the word') === 0)), NEVER_WORDS.map(() => true));
  same('control: the template scan and the claim filter each catch a line the word list would miss; an unfilled value and untidy text are seen too',
    ['We handle the paperwork for you.', 'We fight the carrier for you.', 'Hi undefined, this is Sam.', 'Two  spaces.', 'Double period..', 'A space before , a comma.', 'One line\nthen another.'].map((t) => wordingProblems(t).map((p) => p.split(':')[0])),
    [['template scan'], ['claim wording'], ['a value that was never filled'], ['untidy spacing or punctuation'], ['untidy spacing or punctuation'], ['untidy spacing or punctuation'], ['untidy spacing or punctuation']]);
  same('control: a clean sentence breaks no rule', wordingProblems('Hi Dana, this is Sam with Acme Roofing. What day works for you?'), []);

  const longest = R.drafts({ firstName: 'D'.repeat(500) }, { company: 'C'.repeat(500), rep: 'S'.repeat(500), nowMs: NOW, tz: NY });
  ok('names of any length cannot push a text past 600 characters', longest.every((x) => x.text.length <= 600 && x.text.endsWith(STOP)), longest.map((x) => x.text.length));
  same('...a first name is cut at 30 characters, a rep\'s at 40, a company\'s at 80', longest[2].text.split(' Winter weather')[0], 'Hi ' + 'D'.repeat(30) + ', this is ' + 'S'.repeat(40) + ' with ' + 'C'.repeat(80) + '.');
  same('a name with line breaks or tabs in it becomes one line', R.drafts({ firstName: 'Dana' }, { company: 'Acme\n\tRoofing', rep: ' Sam\n', nowMs: NOW, tz: NY })[0].text.slice(0, 39), 'Hi Dana, this is Sam with Acme Roofing.');
  // a cut through an emoji, or a name stored with half of one: the hand-off link would throw on it
  const cutNames = [
    R.drafts({ firstName: 'D'.repeat(29) + EMOJI + 'x' }, acme),
    R.drafts(dana, { company: 'Acme Roofing', rep: 'S'.repeat(39) + EMOJI + 'x', nowMs: NOW, tz: NY }),
    R.drafts(dana, { company: 'C'.repeat(79) + EMOJI + ' Roofing', rep: 'Sam', nowMs: NOW, tz: NY }),
    R.drafts({ firstName: 'Dana' + EMOJI.charAt(0) }, { company: 'Acme ' + EMOJI.charAt(1) + ' Roofing', rep: EMOJI.charAt(1) + 'Sam' + EMOJI.charAt(0), nowMs: NOW, tz: NY }),
  ];
  same('a name cut inside an emoji, or stored with half of one, still gives drafts that fit in an sms: or mailto: link',
    cutNames.map((set) => set.map((x) => linkable(x.text) === true && linkable(R.emailBody(x.text)) === true && linkable(x.subject) === true)), [[true, true, true], [true, true, true], [true, true, true], [true, true, true]]);
  same('...the half is dropped and the rest of the name is kept', cutNames.map((set) => set[2].text.split(' Winter weather')[0]),
    ['Hi ' + 'D'.repeat(29) + ', this is Sam with Acme Roofing.', 'Hi Dana, this is ' + 'S'.repeat(39) + ' with Acme Roofing.', 'Hi Dana, this is Sam with ' + 'C'.repeat(79) + '.', 'Hi Dana, this is Sam with Acme Roofing.']);
  same('...a whole emoji is kept in a company or rep name, at the very end of the room too; stuck to a first name it is not a name, so that greeting is just "Hi,"',
    [intro({ firstName: 'Dana' + EMOJI }, { company: 'Acme Roofing' }), intro({ firstName: 'D'.repeat(28) + EMOJI + 'x' }, { company: 'Acme Roofing' }), intro(dana, { company: 'Acme ' + EMOJI + ' Roofing' }),
      intro(dana, { company: 'C'.repeat(78) + EMOJI + 'x' }), intro(dana, { company: 'Acme Roofing', rep: 'S'.repeat(38) + EMOJI + 'x' })],
    ['Hi, this is Acme Roofing.', 'Hi, this is Acme Roofing.', 'Hi Dana, this is Acme ' + EMOJI + ' Roofing.',
      'Hi Dana, this is ' + 'C'.repeat(78) + EMOJI + '.', 'Hi Dana, this is ' + 'S'.repeat(38) + EMOJI + ' with Acme Roofing.']);
  ok('control: half an emoji really cannot go into a link, and a whole one can', linkable('Hi Dana' + EMOJI.charAt(0) + ', this is Sam.') !== true && linkable(EMOJI.charAt(1)) !== true && linkable('Hi Dana' + EMOJI) === true);

  const wd = watched({ id: 'L1', firstName: 'Dana', lastName: 'Smith', name: 'Dana Smith', hailHit: { at: stamp(ago(2)), sizeInches: 2 }, address: '12 Elm St', jobValue: 18000, notes: 'x', insCarrier: 'x', claimNumber: 'x' });
  R.drafts(wd.proxy, acme);
  same('a draft is built from the first name and nothing else on the lead (never hailHit, an address, a price or a claim field)', [...wd.seen], ['firstName']);
  const wc = watched({ company: 'Acme Roofing', rep: 'Sam', nowMs: NOW, tz: NY, phone: '(859) 555-0100', website: 'example.com', leads: [] });
  R.drafts(dana, wc.proxy);
  same('...and from the company, rep, time and zone it was given, nothing else', [...wc.seen].sort(), ['company', 'nowMs', 'rep', 'tz']);
  ok('each call returns fresh drafts', R.drafts(dana, acme) !== R.drafts(dana, acme) && R.drafts(dana, acme)[0] !== R.drafts(dana, acme)[0]);
  same('frozen input is fine: drafts never write', quiet(() => R.drafts(deepFreeze({ id: 'L1', firstName: 'Dana' }), deepFreeze({ company: 'Acme Roofing', rep: 'Sam', nowMs: NOW, tz: NY })).length), 3);
}

// ════════════════════════════════════════════════════════════════════════════
T.section('11. The consent gates: textGate(lead), emailGate(lead)');
{
  const NO_PHONE = 'No phone number on file for this customer, so there is no text draft.';
  const NO_TEXT = 'This customer is on Do Not Text or opted out, so there is no text draft. Call or email them.';
  const SAID_NO = 'This customer said no to texts on their form, so there is no text draft. Call or email them.';
  const NO_CONSENT = 'No written texting consent on file for this customer, so there is no text draft. Saying "you can text me" on a call is not consent: texts go only to people who ticked the texting box on a form. Use the email draft or call them.';
  const NO_EMAIL = 'No email address on file for this customer, so there is no email draft.';
  const NO_MAIL = 'This customer asked not to be emailed, so there is no email draft.';
  const yes = { phone: '(513) 555-0100', email: 'pat@example.com', tcpaConsent: true, tcpaConsentAt: stamp(ago(100)) };
  const text = (over) => R.textGate(Object.assign({}, yes, over));
  const mail = (over) => R.emailGate(Object.assign({}, yes, over));

  same('text: a phone and stamped written consent: ok', text(), { ok: true, why: '' });
  same('text: no phone, or fewer than 10 digits', [text({ phone: '' }), text({ phone: '555-0100' }), text({ phone: undefined })].map((g) => g.why), [NO_PHONE, NO_PHONE, NO_PHONE]);
  same('text: phoneDigits will do when phone is empty', text({ phone: '', phoneDigits: '5135550100' }), { ok: true, why: '' });
  same('text: each do-not flag refuses', ['doNotContact', 'dnc', 'doNotText', 'smsOptOut', 'smsOptedOut'].map((f) => text({ [f]: true }).why), [NO_TEXT, NO_TEXT, NO_TEXT, NO_TEXT, NO_TEXT]);
  same('text: a flag reads as set for true, "true", 1 and "1" only (Call Brief\'s own reading)', [true, 'true', 1, '1', false, 'false', 0, '0', 'yes', null, undefined, 2].map((v) => text({ doNotText: v }).ok), [false, false, false, false, true, true, true, true, true, true, true, true]);
  same('text: a no on their form', text({ tcpaConsent: false }), { ok: false, why: SAID_NO });
  same('text: no consent on file, an unstamped yes, or a yes that is not a real true', [text({ tcpaConsent: undefined }), text({ tcpaConsentAt: undefined }), text({ tcpaConsentAt: null }), text({ tcpaConsent: 'true' }), text({ tcpaConsent: 1 })].map((g) => g.why), [NO_CONSENT, NO_CONSENT, NO_CONSENT, NO_CONSENT, NO_CONSENT]);
  same('text: the order of the reasons (no phone, then do-not, then a no, then no consent)', [text({ phone: '', doNotText: true, tcpaConsent: false }).why, text({ doNotText: true, tcpaConsent: false }).why, text({ tcpaConsent: false, tcpaConsentAt: null }).why], [NO_PHONE, NO_TEXT, SAID_NO]);
  same('text: no lead at all is no phone', [quiet(() => R.textGate(null).why), quiet(() => R.textGate(undefined).why), quiet(() => R.textGate({}).why)], [NO_PHONE, NO_PHONE, NO_PHONE]);

  same('email: a real address: ok', [mail(), mail({ email: '  pat@example.com  ' })], [{ ok: true, why: '' }, { ok: true, why: '' }]);
  same('email: none, or not an address', ['', undefined, null, 'pat', 'pat@example', 'pat example@x.com', '@example.com', 'pat@@example.com'].map((e) => mail({ email: e }).why), [1, 2, 3, 4, 5, 6, 7, 8].map(() => NO_EMAIL));
  same('email: each do-not flag refuses', ['doNotContact', 'dnc', 'emailOptOut', 'emailUnsubscribed', 'unsubscribed'].map((f) => mail({ [f]: true }).why), [NO_MAIL, NO_MAIL, NO_MAIL, NO_MAIL, NO_MAIL]);
  same('email: texting consent has no say; Do Not Text alone does not stop an email', [mail({ tcpaConsent: false, tcpaConsentAt: null }).ok, mail({ doNotText: true, smsOptOut: true }).ok], [true, true]);
  same('email: no lead at all is no address', [quiet(() => R.emailGate(null).why), quiet(() => R.emailGate({}).why)], [NO_EMAIL, NO_EMAIL]);
  ok('each call returns a fresh answer; a frozen lead is fine', R.textGate(yes) !== R.textGate(yes) && quiet(() => R.textGate(deepFreeze(Object.assign({}, yes))).ok) === true);

  // The same rules as Call Brief: run its own two functions over the same leads.
  const dialog = { className: '', innerHTML: '', setAttribute() {}, removeAttribute() {}, addEventListener() {}, showModal() {}, close() {}, contains() { return true; }, querySelector() { return null; } };
  const win = {};
  const loaded = quiet(() => K.loadInVm('docs/pro/js/call-brief-ui.js', { window: win, document: { createElement: () => dialog, body: { appendChild() {}, contains() { return false; } }, querySelector: () => null }, setTimeout: setTimeout, Date: Date, Event: function () {} }));
  const CB = win.NBDCallBrief;
  ok('Call Brief loads in a vm and still offers its two gates to tests', !!CB && typeof CB._textConsent === 'function' && typeof CB._emailOk === 'function', typeof loaded === 'string' ? loaded : 'no window.NBDCallBrief._textConsent');
  if (CB && typeof CB._textConsent === 'function' && typeof CB._emailOk === 'function') {
    const FLAG_VALUES = [undefined, null, true, false, 'true', 'false', 1, 0, '1', '0', 'yes', '', 2];
    let rows = 0;
    const differ = [], whys = new Set();
    const check = (l) => {
      const mineT = JSON.stringify(R.textGate(l)), theirsT = JSON.stringify(CB._textConsent(l));
      const mineE = JSON.stringify(R.emailGate(l)), theirsE = JSON.stringify(CB._emailOk(l));
      rows++;
      whys.add(JSON.parse(mineT).why); whys.add(JSON.parse(mineE).why);
      if ((mineT !== theirsT || mineE !== theirsE) && differ.length < 4) differ.push({ lead: l, mine: [mineT, mineE], theirs: [theirsT, theirsE] });
    };
    for (const phone of [undefined, '', '555-0100', '5135550100', '(513) 555-0100', '+1 513 555 0100', 5135550100])
      for (const email of [undefined, '', 'pat@example.com', ' pat@example.com ', 'pat@example', 'not an address'])
        for (const consent of [undefined, null, true, false, 'true', 1])
          for (const consentAt of [undefined, null, 0, 1765000000000, { seconds: 1765000000 }])
            check({ phone: phone, email: email, tcpaConsent: consent, tcpaConsentAt: consentAt });
    for (const flag of ['doNotContact', 'dnc', 'doNotText', 'smsOptOut', 'smsOptedOut', 'emailOptOut', 'emailUnsubscribed', 'unsubscribed'])
      for (const v of FLAG_VALUES) {
        check(Object.assign({}, yes, { [flag]: v }));
        check({ phoneDigits: '5135550100', email: 'pat@example.com', [flag]: v });
      }
    check(null); check(undefined); check({});
    ok('across ' + rows + ' leads (every phone, address, consent and do-not shape) both gates answer exactly as Call Brief\'s do, word for word', rows > 1400 && differ.length === 0, differ);
    same('...and that table reaches every refusal and the ok', [NO_PHONE, NO_TEXT, SAID_NO, NO_CONSENT, NO_EMAIL, NO_MAIL, ''].map((s) => whys.has(s)), [true, true, true, true, true, true, true]);
  }
}

// ════════════════════════════════════════════════════════════════════════════
T.section('12. Pure: no clock, no global, no network; one formatter per zone');
{
  /** A Date that works when given a value and records + throws when asked for the current time. */
  function clockless() {
    const reads = [];
    function D(...args) {
      if (!new.target || args.length === 0) { reads.push('Date()'); throw new Error('the clock was read: Date with no argument'); }
      return Reflect.construct(Date, args, new.target);
    }
    D.prototype = Date.prototype;
    D.UTC = Date.UTC;
    D.parse = Date.parse;
    D.now = () => { reads.push('Date.now()'); throw new Error('the clock was read: Date.now()'); };
    return { Date: D, reads: reads };
  }
  /** Something that throws the moment any of its fields is used. */
  const tripwire = (name, log) => new Proxy(function () {}, { get(t, k) { log.push(name + '.' + String(k)); throw new Error(name + ' was used'); }, apply() { log.push(name + '()'); throw new Error(name + ' was called'); } });
  /** Every public function once, over leads that reach each branch. */
  function exercise(M) {
    const leads = [lead(), lead({ id: 'L2', lastContactedAt: new Date(ago(25)), confirmedSource: 'google' }), lead({ id: 'L3', lastContactedAt: new Date(ago(50)).toISOString(), doNotContact: true }),
      lead({ id: 'L4', followUp: new Date(NOW + DAY) }), lead({ id: 'L5', snoozedUntil: stamp(NOW + DAY) }), lead({ id: 'L6', lastContactedAt: { seconds: ago(3) / 1000 } }), lead({ id: 'L7', _stageRole: 'won' })];
    const o = { nowMs: NOW, tz: NY, days: 21, calls: [row({ leadId: 'L2', startedAtMs: ago(24) })], hasStep: () => false, canChange: () => true, q: '' };
    return JSON.stringify([
      M.config({ reengage: { days: 30 } }), M.config(undefined), M.toMs('2026-12-01T10:00:00'), M.toMs(new Date(NOW)), M.toMs(stamp(NOW)),
      M.lastTouch(leads[0], o.calls, NOW), M.quietDays(leads[0], [], NOW, NY), M.quietDays(leads[0], [], NOW), M.quietDays(leads[0], [], undefined, NY), M.ymdIn(NOW, CHI), M.ymdIn(undefined, NY),
      M.isOpenLead(leads[6]), M.eligible(leads[0], o), M.list(leads, o), M.list(leads, Object.assign({}, o, { tz: CHI, todayYmd: TODAY, q: 'dana' })),
      M.holdFor('done', NOW), M.sourceLabel(leads[1], {}), M.season(NOW, NY), M.season(undefined, NY), M.drafts(leads[0], { company: '', rep: '', nowMs: NOW, tz: NY }), M.drafts(leads[0], {}),
      M.emailBody('x' + STOP), M.hasPlaceholder('[x]'), M.textGate(leads[0]), M.emailGate(leads[0]),
    ]);
  }
  const expected = exercise(R);

  const clock = clockless();
  const used = [];
  const reads = [];
  // Everything a careless module would reach for, loaded with the platform tenant's values: none of it may be touched.
  const page = {
    _companyProfile: { companyName: 'No Big Deal Home Solutions', reengage: { days: 99 }, timeZone: 'Pacific/Auckland' },
    _brand: () => ({ displayName: 'No Big Deal Home Solutions', legalName: 'No Big Deal Home Solutions LLC' }),
    _user: { uid: 'jo', displayName: 'Joe Deal' }, _userSettings: { displayName: 'Joe Deal' }, _userClaims: { role: 'admin' },
    _leads: [lead({ id: 'someone-elses' })], stageRole: () => 'lost', NBDNextStep: NS,
    NBDJurisdiction: { resolveTimeZone: () => 'Pacific/Auckland' }, NBDFlags: { get: () => false },
  };
  const win = new Proxy(page, { get(t, k, r) { if (typeof k === 'string') reads.push(k); return Reflect.get(t, k, r); } });
  const ctx = quiet(() => K.loadInVm(FILE, { window: win, Date: clock.Date, document: tripwire('document', used), localStorage: tripwire('localStorage', used), sessionStorage: tripwire('sessionStorage', used),
    navigator: tripwire('navigator', used), fetch: tripwire('fetch', used), XMLHttpRequest: tripwire('XMLHttpRequest', used), setTimeout: tripwire('setTimeout', used), setInterval: tripwire('setInterval', used) }));
  const V = page.NBDReengage;
  ok('in a browser the module registers as window.NBDReengage, with the same functions as in Node', !!V && typeof ctx !== 'string' && JSON.stringify(Object.keys(V).sort()) === JSON.stringify(Object.keys(R).sort()), typeof ctx === 'string' ? ctx : Object.keys(V || {}));
  if (V) {
    const got = quiet(() => exercise(V));
    ok('with a Date that refuses to tell the time, every function still gives the same answers', got === expected, got === expected ? undefined : String(got).slice(0, 300));
    same('...and the clock was never asked, not even inside a try', clock.reads, []);
    same('...no global on the page was read (the brand, the user, the profile, the leads, the stage roles, the flags)', reads, []);
    same('...and the document, storage, the network and timers were never used', used, []);
    const unnamed = V.drafts({ firstName: 'Dana' }, { company: '', rep: '', nowMs: NOW, tz: NY }).map((x) => x.text + ' ' + x.subject).join(' ');
    ok('...so an unnamed tenant\'s drafts say "our team" even on a page full of the platform tenant\'s values', unnamed.indexOf('this is our team. ') !== -1 && NBD_ONLY.every((n) => unnamed.toLowerCase().indexOf(n.toLowerCase()) === -1), unnamed.slice(0, 200));
    same('...a missing setting reads as 21 there (not the page\'s 99), and the page\'s own stage-role function is never asked (it says lost; the lead reads open)', [V.config(undefined).days, V.config({}).days, V.isOpenLead({ id: 'x', stage: 'inspected' }), V.eligible(lead(), opts())], [21, 21, true, true]);
  }
  same('control: that Date does throw, and does record, when the time is asked for', [quiet(() => new clock.Date()), quiet(() => clock.Date.now()), quiet(() => clock.Date()), clock.reads.length, new clock.Date(NOW).getTime()],
    ['threw: the clock was read: Date with no argument', 'threw: the clock was read: Date.now()', 'threw: the clock was read: Date with no argument', 3, NOW]);
  const tripped = [];
  same('control: a tripwire does trip', [quiet(() => tripwire('document', tripped).body), quiet(() => tripwire('fetch', tripped)('/x')), tripped], ['threw: document was used', 'threw: fetch was called', ['document.body', 'fetch()']]);

  // one Intl.DateTimeFormat per zone, however many leads
  const made = [];
  class CountingFormat {
    constructor(locale, o) { made.push(o && o.timeZone); this.inner = new Intl.DateTimeFormat(locale, o); }
    format(x) { return this.inner.format(x); }
    formatToParts(x) { return this.inner.formatToParts(x); }
  }
  const C = K.loadInVm(FILE, { Intl: { DateTimeFormat: CountingFormat } }).NBDReengage;
  const many = [];
  for (let i = 0; i < 500; i++) many.push(lead({ id: 'm' + i, lastContactedAt: stamp(ago(21 + (i % 40))) }));
  const firstRun = C.list(many, opts()).total;
  C.list(many, opts({ tz: CHI }));
  C.list(many, opts());
  many.forEach((l) => C.quietDays(l, [], NOW, NY));
  C.drafts(many[0], { nowMs: NOW, tz: NY });
  same('2,000 day counts in two zones build exactly two formatters (one per zone, reused)', [firstRun, made], [500, [NY, CHI]]);
  const builtFor = (zone) => made.filter((z) => z === zone).length;
  const flood = [];
  for (let i = 0; i < 200; i++) flood.push(C.ymdIn(NOW, i < 12 ? 'Etc/GMT+' + i : 'Nope/Zone' + i));
  same('a zone name the browser does not know still answers, as Eastern (and a real one as itself)', [flood[0], flood[11], flood[12], flood[199], C.ymdIn(Date.parse('2026-12-10T08:00:00Z'), 'Nope/Zone12'), C.ymdIn(Date.parse('2026-12-10T08:00:00Z'), 'Etc/GMT+11')],
    ['2026-12-10', '2026-12-10', '2026-12-10', '2026-12-10', '2026-12-10', '2026-12-09']);
  const before = builtFor(CHI);
  C.ymdIn(NOW, CHI);
  same('...and the cache lets go: after 200 different zone names an early zone\'s formatter is built again, so it cannot grow without end', [before, builtFor(CHI)], [1, 2]);

  // a browser whose en-CA date is not year-month-day
  class UsStyleFormat {
    constructor(locale, o) { this.inner = new Intl.DateTimeFormat('en-US', o); }
    format(x) { return this.inner.format(x); }                 // 12/10/2026
    formatToParts(x) { return this.inner.formatToParts(x); }
  }
  const U = K.loadInVm(FILE, { Intl: { DateTimeFormat: UsStyleFormat } }).NBDReengage;
  same('a browser that writes en-CA dates another way still gets the right day (the parts are put together by hand)',
    [new UsStyleFormat('en-CA', { timeZone: NY, year: 'numeric', month: '2-digit', day: '2-digit' }).format(NOW), U.ymdIn(NOW, NY), U.ymdIn(Date.parse('2026-12-10T02:00:00Z'), NY),
      U.quietDays({ id: 'p', lastContactedAt: Date.parse('2026-11-19T04:59:59Z') }, [], Date.parse('2026-12-10T05:00:01Z'), NY), U.season(Date.parse('2026-12-01T04:59:59Z'), NY)],
    ['12/10/2026', '2026-12-10', '2026-12-09', 22, 'fall']);
  class UnpaddedFormat {
    constructor(locale, o) { this.inner = new Intl.DateTimeFormat('en-US', { timeZone: o.timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }); }
    format(x) { return this.inner.format(x); }                 // 3/5/2027
    formatToParts(x) { return this.inner.formatToParts(x); }
  }
  const P = K.loadInVm(FILE, { Intl: { DateTimeFormat: UnpaddedFormat } }).NBDReengage;
  same('...one that hands back single-digit months and days too', [new UnpaddedFormat('en-CA', { timeZone: NY }).format(Date.parse('2027-03-05T17:00:00Z')), P.ymdIn(Date.parse('2027-03-05T17:00:00Z'), NY), P.quietDays({ id: 'p', lastContactedAt: Date.parse('2027-02-07T17:00:00Z') }, [], Date.parse('2027-03-05T17:00:00Z'), NY)],
    ['3/5/2027', '2027-03-05', 26]);
  class BrokenFormat { format() { return 'Thursday'; } formatToParts() { throw new Error('no parts'); } }
  const B = K.loadInVm(FILE, { Intl: { DateTimeFormat: BrokenFormat } }).NBDReengage;
  const N = K.loadInVm(FILE, { Intl: undefined }).NBDReengage;
  same('a browser that cannot tell the day at all: no day, nobody listed, a draft with no season, and no throw',
    [B, N].map((M) => quiet(() => [M.ymdIn(NOW, NY), M.quietDays(lead(), [], NOW, NY), M.list([lead()], opts()).total, M.eligible(lead(), opts()), M.season(NOW, NY), M.drafts({ firstName: 'Dana' }, { company: 'Acme Roofing', nowMs: NOW, tz: NY })[2].subject])),
    [['', null, 0, false, '', 'Your roof'], ['', null, 0, false, '', 'Your roof']]);

  // the module's own text, comments stripped: the calls above only prove the paths they took
  const MODULE_CODE = K.stripJsComments(K.read(FILE));
  const OFF_LIMITS = [/Date\.now\s*\(/, /new\s+Date\s*\(\s*\)/, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|httpsCallable/, /\bupdateDoc\b|\bsetDoc\b|\baddDoc\b|serverTimestamp\s*\(/, /\bdocument\b|\blocalStorage\b|\bsessionStorage\b|\bnavigator\b/,
    /setTimeout|setInterval/, /hailHit|updatedAt|lastActivityAt|PortalOpen/, /toLocale(?:Date|Time)?String|getTimezoneOffset|\.get(?:Hours|Date|Day|Month|FullYear)\s*\(/, /Math\.random/,
    /\bNBD(?!Reengage\b)[A-Za-z]+|_companyProfile|_brand\b|_userSettings|_userClaims|_leads\b/];
  const breaches = OFF_LIMITS.filter((re) => re.test(MODULE_CODE)).map(String);
  ok('nowhere in its code: a clock read, a network or Firestore call, the DOM, storage, a timer, the device\'s local time, another module\'s global, or a field it must not use', breaches.length === 0, breaches);
  same('control: those patterns do see what they are for', OFF_LIMITS.map((re) => re.test('x = Date.now(); new Date(); fetch(u); updateDoc(r); document.body; setTimeout(f); lead.updatedAt; d.toLocaleDateString(); Math.random(); NBDFlags.get(n)')), OFF_LIMITS.map(() => true));
  ok('control: its own global is allowed by them', !OFF_LIMITS.some((re) => re.test('root.NBDReengage = api;')));
}

// ════════════════════════════════════════════════════════════════════════════
T.section('13. Customer wording is scanned with the rest of the CRM\'s templates');
{
  ok('the file is on the outbound-template scan\'s list', Scan.TEMPLATE_FILES.includes(FILE));
  same('...and that scan finds nothing in it', quiet(() => Scan.scanFile(FILE)), []);
  same('control: the scan does find a banned word in a file\'s text', Scan.scanSource('var a = "Our licensed crew";').map((h) => h.id), ['licensed']);
}

T.done();
