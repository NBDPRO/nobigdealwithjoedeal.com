#!/usr/bin/env node
/**
 * tests/calls-email-new-or-due-2026-12-10.test.js — the afternoon "Calls: N …"
 * email stops resending the standing list (Jo, 2026-12-10: "stop resending the
 * same ~40 open items every day. Only email new or due-today promises, and add a
 * one-click dismiss/snooze").
 *
 *   1. ping-volume-logic: itemKey / digestKeys / dueToday / sweepFresh
 *   2. the email: "new or due today" wording, the still-open count, one-tap Done
 *      and snooze links under every call row (not under a promise-TASK row)
 *   3. runSweep end to end against a fake Firestore holding a 40-item standing
 *      list: day 1 lists only what started in the last 24 h, day 2 and day 3 send
 *      NOTHING for the same list, a new call comes alone, a task due today comes
 *      again, an urgent call is not repeated, a changed promise is new, a failed
 *      stamp read never dumps the list, the 07:15 slot and a failed task read
 *      still list everything, and every subject carries the system label
 *   4. the stamp holds ids and hashes only: no name, number or promise text
 *
 * The one-tap page half: tests/call-center-email-one-tap-2026-12-10.test.js.
 * Every absence is paired with a presence control from the same fixture.
 * Run: node tests/calls-email-new-or-due-2026-12-10.test.js
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
process.env.CALL_WATCH_ENABLED = 'true';
process.env.CALL_CENTER_INGEST_ENABLED = 'false';
process.env.CALL_CENTER_TRANSCRIBE_ENABLED = 'false';
delete process.env.TEXT_NOTES_ENABLED;

const L = require(path.join(ROOT, 'functions/call-center-logic.js'));
const PV = require(path.join(ROOT, 'functions/ping-volume-logic.js'));
const SM = require(path.join(ROOT, 'functions/system-mail.js'));
const CCmod = require(path.join(ROOT, 'functions/call-center.js'));
const CC = CCmod._test;
const OWNER = CC.OWNER;

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const H = 3600000, D = 24 * H;
const NOW = Date.parse('2026-12-10T20:15:00Z');            // Thu 15:15 ET
const TODAY = PV.etYmd(NOW);
const jo = (text) => ({ who: 'jo', text });

// ── fixtures: a standing list of 40 open calls, none with a date ──────────
const standing = [];
for (let i = 0; i < 40; i++) {
  standing.push({ id: 'cube_old' + String(i).padStart(2, '0'), userId: OWNER, status: 'noted', startedAtMs: NOW - 3 * D - i * H, leadId: null,
    contactName: 'Old Caller ' + i, phoneDigits: '513555' + String(1000 + i), promises: [jo('call back about roof ' + i)], summary: 'old call ' + i, callType: 'lead' });
}
const newCall = (id, extra) => Object.assign({ id, userId: OWNER, status: 'noted', startedAtMs: NOW - 2 * H, leadId: null, contactName: 'Newman Brand', phoneDigits: '5135559001', promises: [jo('send the quote')], summary: 'fresh call', callType: 'lead' }, extra || {});

function sweepDb(opts) {
  opts = opts || {};
  const store = Object.assign({ ['users/' + OWNER]: { email: 'jo@example.invalid' } }, opts.docs || {});
  const tasks = opts.tasks || {};
  const q = (arr) => { const o = { where: () => o, orderBy: () => o, limit: () => o, get: async () => { const dd = arr.map((r) => ({ id: r.id, data: () => r })); return { docs: dd, forEach: (fn) => dd.forEach(fn) }; } }; return o; };
  return {
    store,
    collection(n) {
      if (n === 'phone_calls') return q(opts.rows || []);
      if (n === 'users') return { doc: (id) => ({ get: async () => ({ exists: ('users/' + id) in store, data: () => store['users/' + id] }) }) };
      if (n === 'companies') return { doc: () => ({ collection: () => ({ get: async () => ({ docs: [] }) }) }) };
      return q([]);
    },
    collectionGroup: () => { const o = { where: () => o, get: async () => { if (opts.failTasks) throw new Error('tasks unavailable'); return { docs: [], forEach() {} }; } }; return o; },
    doc: (p) => ({
      path: p,
      get: async () => { if (opts.failSig && p === 'integrations/digestSig') throw new Error('sig read failed'); return { exists: p in store, data: () => store[p] }; },
      set: async (v) => { store[p] = v; },
    }),
    getAll: async (...refs) => refs.map((r) => ({ exists: r.path in tasks, data: () => tasks[r.path] })),
  };
}
const sent = [];
const send = async (m) => { sent.push(m); };
const sweep = (db, nowMs, slot) => CC.runSweep({ db, live: true, nowMs: nowMs || NOW, slot: slot || 'pm', absorbed: false, send });
const names = (m) => (m.text.match(/Old Caller \d+|Newman Brand|Due Dana|Urgent Una|Brand Two/g) || []);

(async () => {
  console.log('\n1. ping-volume-logic: what is new, what is due today');
  const A = { callId: 'cA', kind: 'nofile', due: TODAY, promises: ['send the quote'], who: 'Dana Rivers', phoneDigits: '5135550150', startedAtMs: NOW - 5 * D };
  ok('itemKey: id | kind | a short hash, with no name, number or promise text in it', (() => { const k = PV.itemKey(A); return /^cA\|nofile\|[0-9a-z]+$/.test(k) && !/Dana|5135550150|quote/.test(k); })(), PV.itemKey(A));
  ok('itemKey: the same item is the same key on any day (the date is not in it)', PV.itemKey(A) === PV.itemKey(Object.assign({}, A, { due: '2026-12-11', startedAtMs: 1 })));
  ok('control: a new promise on the same call is a different key', PV.itemKey(A) !== PV.itemKey(Object.assign({}, A, { promises: ['send the quote', 'call the adjuster'] })));
  ok('control: the same call turning urgent is a different key', PV.itemKey(A) !== PV.itemKey(Object.assign({}, A, { kind: 'urgent' })));
  ok('itemKey: a promise-TASK row (no callId) is keyed by its lead', PV.itemKey({ kind: 'promise', leadId: 'L7', promises: ['x'] }).startsWith('L7|promise|') && PV.itemKey({ kind: 'promise', leadId: 'L7', promises: ['x'] }) !== PV.itemKey({ kind: 'promise', leadId: 'L8', promises: ['x'] }));
  const many = []; for (let i = 0; i < 600; i++) many.push({ callId: 'c' + i, kind: 'due', promises: [] });
  ok('digestKeys: one key per distinct item, capped at 500', PV.digestKeys(many).length === 500 && PV.digestKeys([A, A, A]).length === 1 && PV.digestKeys([]).length === 0 && PV.digestKeys(null).length === 0);

  ok('dueToday: a dated task or promise whose date is today', PV.dueToday({ kind: 'due', due: TODAY }, TODAY) === true && PV.dueToday({ kind: 'promise', due: TODAY }, TODAY) === true);
  ok('control: yesterday\'s or tomorrow\'s date is not today', PV.dueToday({ kind: 'due', due: '2026-12-09' }, TODAY) === false && PV.dueToday({ kind: 'due', due: '2026-12-11' }, TODAY) === false);
  ok('control: an urgent or no-customer row never counts (its date is a stand-in for "today")', PV.dueToday({ kind: 'urgent', due: TODAY }, TODAY) === false && PV.dueToday({ kind: 'nofile', due: TODAY }, TODAY) === false && PV.dueToday(null, TODAY) === false);

  const items5 = [A, { callId: 'cB', kind: 'due', due: '2026-12-08', promises: ['x'], startedAtMs: NOW - 4 * D }, { callId: 'cC', kind: 'due', due: TODAY, promises: ['y'], startedAtMs: NOW - 6 * D }];
  let f = PV.sweepFresh({ last: { keys: PV.digestKeys(items5) }, items: items5, todayYmd: TODAY, nowMs: NOW });
  ok('sweepFresh: with a baseline, an item it listed before is NOT fresh, unless it is due today', f.fresh.length === 1 && f.fresh[0].callId === 'cC' && f.baseline === false, f);
  f = PV.sweepFresh({ last: { keys: PV.digestKeys([A]) }, items: items5, todayYmd: TODAY, nowMs: NOW });
  ok('control: an item not in the baseline is fresh (B is new; C is new and due today)', f.fresh.map((i) => i.callId).sort().join() === 'cB,cC', f);
  f = PV.sweepFresh({ last: { keys: [] }, items: items5, todayYmd: TODAY, nowMs: NOW });
  ok('control: an empty baseline lists everything (every item is new)', f.fresh.length === 3);
  f = PV.sweepFresh({ last: { ymd: '2026-12-09', sig: 'old' }, items: items5, todayYmd: TODAY, nowMs: NOW });
  ok('a stamp from before this rule (no keys): only the last 24 h + due today, never the standing list', f.baseline === true && f.fresh.map((i) => i.callId).join() === 'cC', f);
  f = PV.sweepFresh({ last: null, items: items5.concat([{ callId: 'cD', kind: 'nofile', due: TODAY, promises: ['z'], startedAtMs: NOW - 2 * H }]), todayYmd: TODAY, nowMs: NOW });
  ok('control: no stamp at all, a call from the last 24 h IS listed', f.baseline === true && f.fresh.map((i) => i.callId).sort().join() === 'cC,cD', f);

  console.log('\n2. the email: new or due today, with one-tap links');
  const row = (id, kind, extra) => Object.assign({ callId: id, kind, due: TODAY, who: 'Name ' + id, promises: ['do ' + id], summary: 's ' + id, startedAtMs: NOW - H, phoneDigits: '5135550101', channel: 'call', leadId: null }, extra || {});
  const two = [row('cube_a1', 'nofile'), row('cube_b2', 'due', { leadId: 'LB' })];
  let m = L.buildSweepEmail({ items: two, todayYmd: TODAY, slot: 'pm', fresh: { openTotal: 42 } });
  ok('subject: counts only what this email lists, says new or due today', m.subject === 'Calls: 2 new or due today (afternoon check)', m.subject);
  ok('control: without fresh the subject is the old one', L.buildSweepEmail({ items: two, todayYmd: TODAY, slot: 'pm' }).subject === 'Calls: 2 things you said you\'d do (afternoon check)');
  ok('the intro says only new or due today, and how many more are still open', /Only what is new since your last digest, or due today \(40 more are still open and not repeated here\)/.test(m.html) && /40 more are still open and not repeated here: https:\/\/nobigdealwithjoedeal\.com\/pro\/dashboard\.html\?open=promises#calls/.test(m.text), m.text);
  ok('the button opens the whole list, not "work through all 2"', /Open all 42 in the Call Center →/.test(m.html) && !/Work through all 2/.test(m.html));
  ok('control: nothing else open → the old button, no "still open" line', (() => { const e = L.buildSweepEmail({ items: two, todayYmd: TODAY, slot: 'pm', fresh: { openTotal: 2 } }); return /Work through all 2, one at a time →/.test(e.html) && !/still open and not repeated/.test(e.html + e.text); })());
  const hrefs = (m.html.match(/href="([^"]+)"/g) || []).map((h) => h.slice(6, -1).replace(/&amp;/g, '&'));
  const doLinks = hrefs.filter((h) => /[?&]do=/.test(h)).map((h) => { const u = new URL(h); return u.searchParams.get('item') + ':' + u.searchParams.get('do'); });
  ok('every call row carries Done + Tomorrow + 3 days + 1 week', doLinks.sort().join() === ['cube_a1:done', 'cube_a1:snooze1', 'cube_a1:snooze3', 'cube_a1:snooze7', 'cube_b2:done', 'cube_b2:snooze1', 'cube_b2:snooze3', 'cube_b2:snooze7'].join(), doLinks);
  const withPromise = L.buildSweepEmail({ items: [row('promise:LP1', 'promise', { leadId: 'LP1' })], todayYmd: TODAY, slot: 'pm', fresh: { openTotal: 5 } });
  ok('control: a promise-TASK row has no one-tap links (no call to act on), only "Open the customer"', !/[?&]do=/.test(withPromise.html + withPromise.text) && /Open the customer/.test(withPromise.html));
  const evil = L.buildSweepEmail({ items: [row('cube_x', 'nofile', { who: '<img src=x onerror=alert(1)>', promises: ['"><script>alert(2)</script>'] })], todayYmd: TODAY, slot: 'pm', fresh: { openTotal: 1 } });
  ok('caller text is still escaped in the HTML part', !/<img src=x|<script>alert/.test(evil.html) && /&lt;img src=x/.test(evil.html));
  const urgent = L.buildSweepEmail({ items: [row('cube_u', 'urgent')], todayYmd: TODAY, slot: 'pm', fresh: { openTotal: 1 } });
  ok('an urgent row keeps its 🚨 in the subject', urgent.subject.startsWith('🚨 Calls: 1 new or due today'), urgent.subject);
  const am = L.buildSweepEmail({ items: two, todayYmd: TODAY, slot: 'am' });
  ok('control: the 07:15 email (no fresh) still carries the one-tap links', /[?&]do=snooze3/.test(am.html.replace(/&amp;/g, '&')));
  const lots = []; for (let i = 0; i < 20; i++) lots.push(row('cube_l' + i, 'nofile'));
  const big = L.buildSweepEmail({ items: lots, todayYmd: TODAY, slot: 'pm', fresh: { openTotal: 60 } });
  ok('a long fresh list still shows the first 15 and "+5 more"', (big.html.match(/do=done/g) || []).length === 15 && /\+ 5 more/.test(big.html));

  console.log('\n3. runSweep: day 1, day 2, day 3');
  let db = sweepDb({ rows: standing.concat([newCall('cube_new1')]) });
  let r = await sweep(db);
  ok('day 1 (the stamp has no keys yet): ONE email, listing only the call from the last 24 h', r.state === 'sent' && sent.length === 1 && names(sent[0]).join() === 'Newman Brand' && !/Old Caller/.test(sent[0].html), { state: r.state, n: sent.length, who: sent[0] && names(sent[0]) });
  ok('…its subject says 1 new or due today, labelled [NBD Pro System]', sent[0].subject === SM.SYSTEM_PREFIX + ' Calls: 1 new or due today (afternoon check)', sent[0].subject);
  ok('…and says the other 40 are still open and not repeated', /40 more are still open and not repeated here/.test(sent[0].text), sent[0].text);
  ok('…to the owner\'s email', sent[0].to === 'jo@example.invalid');
  const stamp1 = db.store['integrations/digestSig'];
  ok('the stamp lists all 41 open items by key, dated today', stamp1 && stamp1.n === 41 && stamp1.keys.length === 41 && stamp1.ymd === TODAY && stamp1.by === 'sweep-pm', stamp1 && { n: stamp1.n, k: stamp1.keys && stamp1.keys.length, ymd: stamp1.ymd });
  const stampText = JSON.stringify(stamp1);
  ok('…ids and hashes only: no caller name, number, summary or promise text in it', !/Old Caller|Newman|513555|call back|send the quote|fresh call|roof/.test(stampText), stampText.slice(0, 200));

  sent.length = 0;
  db = sweepDb({ rows: standing.concat([newCall('cube_new1')]), docs: { 'integrations/digestSig': stamp1 } });
  r = await sweep(db, NOW + 60000);
  ok('later the same day, the same 41: nothing sent', r.state === 'unchanged' && sent.length === 0, { state: r.state, n: sent.length });
  ok('…and the stamp is refreshed (so a run that finds nothing new still records what is open)', db.store['integrations/digestSig'].atMs === NOW + 60000);

  db = sweepDb({ rows: standing.concat([newCall('cube_new1')]), docs: { 'integrations/digestSig': stamp1 } });
  r = await sweep(db, NOW + D);
  ok('THE NEXT DAY, the same 41 still open: nothing sent (was: all 41 again)', r.state === 'unchanged' && sent.length === 0, { state: r.state, n: sent.length });
  const stamp2 = db.store['integrations/digestSig'];
  ok('…the stamp moves to the new day and keeps the 41 keys', stamp2.ymd === PV.etYmd(NOW + D) && stamp2.keys.length === 41);

  db = sweepDb({ rows: standing.concat([newCall('cube_new1'), newCall('cube_new2', { contactName: 'Brand Two', phoneDigits: '5135559002', startedAtMs: NOW + D - H })]), docs: { 'integrations/digestSig': stamp2 } });
  r = await sweep(db, NOW + D);
  ok('day 2 + ONE new call: that call, alone', r.state === 'sent' && sent.length === 1 && names(sent[0]).join() === 'Brand Two' && /Calls: 1 new or due today/.test(sent[0].subject) && /41 more are still open/.test(sent[0].text), { state: r.state, who: sent[0] && names(sent[0]), s: sent[0] && sent[0].subject });
  ok('…and the stamp now holds all 42', db.store['integrations/digestSig'].keys.length === 42);
  const stamp3 = db.store['integrations/digestSig'];

  console.log('\n4. due today comes again, overdue and urgent do not repeat');
  sent.length = 0;
  const dueCall = { id: 'cube_due1', userId: OWNER, status: 'noted', startedAtMs: NOW - 5 * D, leadId: 'LD', contactName: 'Due Dana', phoneDigits: '5135559100', promises: [jo('send the contract')], summary: 'contract', callType: 'customer' };
  const taskPath = 'leads/LD/tasks/cube-cube_due1';
  const rowsDue = standing.concat([dueCall]);
  // an earlier digest today (the brief) already listed it, so its key is in the stamp; it is due today
  db = sweepDb({ rows: rowsDue, tasks: { [taskPath]: { dueDate: TODAY, done: false } }, docs: { 'integrations/digestSig': { ymd: TODAY, sig: 'x', keys: [] } } });
  r = await sweep(db);       // empty baseline: learn the keys of this exact list
  const learned = db.store['integrations/digestSig'];
  ok('(setup) a list with a task due today was sent once', r.state === 'sent' && names(sent[0]).includes('Due Dana'), { state: r.state, who: sent[0] && names(sent[0]) });
  sent.length = 0;
  db = sweepDb({ rows: rowsDue, tasks: { [taskPath]: { dueDate: TODAY, done: false } }, docs: { 'integrations/digestSig': learned } });
  r = await sweep(db, NOW + 3 * H);
  ok('the same day, the same list: the task due TODAY is listed again, and only it (the 40 standing items are not)', r.state === 'sent' && names(sent[0]).join() === 'Due Dana' && /Calls: 1 new or due today/.test(sent[0].subject), { state: r.state, who: sent[0] && names(sent[0]) });
  sent.length = 0;
  db = sweepDb({ rows: rowsDue, tasks: { [taskPath]: { dueDate: TODAY, done: false } }, docs: { 'integrations/digestSig': learned } });
  r = await sweep(db, NOW + D);
  ok('control: tomorrow that task is overdue, not due today: not repeated', r.state === 'unchanged' && sent.length === 0, { state: r.state, n: sent.length });

  sent.length = 0;
  const urgentCall = newCall('cube_urg1', { contactName: 'Urgent Una', phoneDigits: '5135559200', urgent: true, startedAtMs: NOW - 3 * H });
  db = sweepDb({ rows: standing.concat([urgentCall]), docs: { 'integrations/digestSig': { ymd: PV.etYmd(NOW - D), sig: 'x', keys: PV.digestKeys([]).concat(['someone|due|0']) } } });
  r = await sweep(db);
  ok('an urgent call the last digest did not list: emailed, 🚨 in the subject', r.state === 'sent' && /^\[NBD Pro System\] 🚨 Calls: 41 new or due today/.test(sent[0].subject), sent[0] && sent[0].subject);
  const urgentStamp = db.store['integrations/digestSig'];
  sent.length = 0;
  db = sweepDb({ rows: standing.concat([urgentCall]), docs: { 'integrations/digestSig': urgentStamp } });
  r = await sweep(db, NOW + 2 * H);
  ok('control: two hours later the same urgent call is not mailed again (its date is a stand-in for today)', r.state === 'unchanged' && sent.length === 0, { state: r.state, n: sent.length });

  console.log('\n5. a changed item is new; a failed read never dumps the list');
  sent.length = 0;
  const changed = standing.slice();
  changed[7] = Object.assign({}, changed[7], { promises: [jo('call back about roof 7'), jo('and bring the sample')] });
  db = sweepDb({ rows: changed.concat([newCall('cube_new1')]), docs: { 'integrations/digestSig': stamp1 } });
  r = await sweep(db, NOW + D);
  ok('one more promise on an old call: that call is listed again, alone', r.state === 'sent' && names(sent[0]).join() === 'Old Caller 7' && /bring the sample/.test(sent[0].text), { state: r.state, who: sent[0] && names(sent[0]) });
  sent.length = 0;
  db = sweepDb({ rows: standing.concat([newCall('cube_new1')]), docs: { 'integrations/digestSig': stamp1 }, failSig: true });
  r = await sweep(db, NOW);
  ok('a failed stamp read: lists the last 24 h only (one call), never all 41', r.state === 'sent' && names(sent[0]).join() === 'Newman Brand' && sent.length === 1, { state: r.state, who: sent[0] && names(sent[0]) });
  sent.length = 0;
  db = sweepDb({ rows: standing, docs: { 'integrations/digestSig': stamp1 }, failSig: true });
  r = await sweep(db, NOW);
  ok('…and with nothing from the last 24 h, nothing is sent at all (a hiccup does not become a 40-item email)', r.state === 'unchanged' && sent.length === 0, { state: r.state, n: sent.length });
  sent.length = 0;
  db = sweepDb({ rows: standing.concat([newCall('cube_new1')]), docs: { 'integrations/digestSig': { ymd: '2026-12-09', sig: 'legacy', n: 41 } } });
  r = await sweep(db, NOW);
  ok('a stamp from before this change (no keys): the same, last 24 h only', r.state === 'sent' && names(sent[0]).join() === 'Newman Brand', { state: r.state, who: sent[0] && names(sent[0]) });
  ok('…and it writes the keys, so tomorrow has a baseline', Array.isArray(db.store['integrations/digestSig'].keys) && db.store['integrations/digestSig'].keys.length === 41);

  console.log('\n6. the other ways it still lists everything');
  sent.length = 0;
  db = sweepDb({ rows: standing.concat([newCall('cube_new1')]), docs: { 'integrations/digestSig': stamp1 } });
  r = await sweep(db, NOW, 'am');
  ok('the 07:15 slot (when the brief does not absorb it) is not filtered: the full list, still labelled', r.state === 'sent' && /^\[NBD Pro System\] Calls: 41 things you said you'd do$/.test(sent[0].subject) && !/new or due today/.test(sent[0].subject) && (sent[0].html.match(/do=done/g) || []).length === 15, sent[0] && sent[0].subject);
  sent.length = 0;
  db = sweepDb({ rows: standing.concat([newCall('cube_new1')]), docs: { 'integrations/digestSig': stamp1 }, failTasks: true });
  r = await sweep(db);
  ok('a failed promise-task read: the whole list with the "could not check" warning (not an all-clear), labelled', r.state === 'sent' && /could not check/i.test(sent[0].text) && /^\[NBD Pro System\] Calls: 41 things you said you'd do/.test(sent[0].subject), { state: r.state, s: sent[0] && sent[0].subject });
  ok('…and it does not overwrite the stamp (a warning list is never the baseline)', db.store['integrations/digestSig'] === stamp1);
  sent.length = 0;
  r = await CC.runSweep({ db: sweepDb({ rows: standing.concat([newCall('cube_new1')]) }), live: false, nowMs: NOW, slot: 'pm', absorbed: false, send });
  ok('control: not live (the flag is off) → a dry run, nothing sent', r.state === 'dry_run' && sent.length === 0);
  r = await CC.runSweep({ db: sweepDb({ rows: [] }), live: true, nowMs: NOW, slot: 'pm', absorbed: false, send });
  ok('control: nothing open at all → "nothing", nothing sent', r.state === 'nothing' && sent.length === 0);

  console.log('\n7. every sweep subject is labelled');
  ok('the label helper is idempotent (a subject that already has it is not doubled)', SM.systemSubject(SM.systemSubject('Calls: 1')) === SM.SYSTEM_PREFIX + ' Calls: 1');
  const subjects = []; sent.length = 0;
  for (const [rows, docs, slot] of [[standing.concat([newCall('cube_new1')]), {}, 'pm'], [standing.concat([newCall('cube_new1')]), { 'integrations/digestSig': stamp1 }, 'am']]) {
    await sweep(sweepDb({ rows, docs }), NOW, slot);
  }
  sent.forEach((x) => subjects.push(x.subject));
  ok('every email this sweep sent starts with [NBD Pro System]', subjects.length === 2 && subjects.every((s) => s.startsWith('[NBD Pro System] ')), subjects);

  console.log('\n8. the brief\'s stamp carries the keys too');
  const items = [A, { callId: 'cB', kind: 'due', due: TODAY, promises: ['y'], startedAtMs: NOW }];
  const bdb = sweepDb({});
  await CCmod.stampDigest(bdb, items, NOW, 'brief');
  const bs = bdb.store['integrations/digestSig'];
  ok('stampDigest writes sig, keys, n, ymd and who wrote it', bs && bs.sig === PV.digestSig(items) && JSON.stringify(bs.keys) === JSON.stringify(PV.digestKeys(items)) && bs.n === 2 && bs.ymd === TODAY && bs.by === 'brief', bs);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
