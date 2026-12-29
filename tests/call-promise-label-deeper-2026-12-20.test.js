#!/usr/bin/env node
/**
 * tests/call-promise-label-deeper-2026-12-20.test.js — J-043 (Joe approved
 * all nine Call Center recommendations, 2026-12-20).
 *
 *   1. Promise draft texts: fixed words, first name only, never a price,
 *      coverage or claim talk; no draft for Order materials or waiting.
 *   2. Due times: the When quick picks, past-time refusal, late = past the
 *      day or past the time today.
 *   3. callCenterAction: Nothing owed is recorded; Kept it closes a promise
 *      riding on a call and Undo reopens it; a move to a new time on the
 *      same day; attach `only` files one call on a claim without touching
 *      the customer's phone or the adjuster's other calls.
 *   4. Wiring: the sheets offer what was approved (source checks kept few).
 *
 * Run: node tests/call-promise-label-deeper-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PL = require(path.join(ROOT, 'docs', 'pro', 'js', 'promise-logic.js'));
const M = require(path.join(ROOT, 'functions', 'call-center.js'));
const { callAction, COLLECTION } = M._test;

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

(async () => {
  console.log('\n1. Draft texts to keep a promise');
  const kinds = ['callback', 'visit', 'estimate', 'invoice', 'docs', 'other', 'text'];
  const drafts = kinds.map((k) => PL.promiseDraft({ kind: k, recipientName: 'Dana Whitfield', from: 'Joe with No Big Deal' }));
  ok('a draft for every customer-facing kind', drafts.every((d) => d && d.channel === 'text' && d.text.length > 20));
  ok('first name only, greeting and who it is from', drafts.every((d) => /^Hi Dana, it’s Joe with No Big Deal\./.test(d.text) && !/Whitfield/.test(d.text)));
  ok('no price, money, coverage or claim words', drafts.every((d) => !/\$|\d{2,}|price|cost|coverage|deductible|claim|insurance|guarantee/i.test(d.text)));
  ok('no draft for Order materials or a waiting item', PL.promiseDraft({ kind: 'order' }) === null && PL.promiseDraft({ kind: 'waiting' }) === null && PL.promiseDraft({ kind: 'bogus' }) === null);
  ok('markup in the name or from line is dropped', !/[<>]/.test(PL.promiseDraft({ kind: 'callback', recipientName: '<b>Dana</b>', from: '<i>Joe</i>' }).text));

  console.log('\n2. Due times');
  const at = (h, m) => new Date(2026, 11, 21, h, m, 0).getTime();   // Mon 2026-12-21, local
  ok('In 1 hour rounds up to the quarter hour', JSON.stringify(PL.whenFromChip('hour', at(15, 7))) === JSON.stringify({ ymd: '2026-12-21', hm: '16:15' }));
  ok('In 1 hour late at night lands tomorrow', PL.whenFromChip('hour', at(23, 30)).ymd === '2026-12-22');
  ok('End of day: today before it, tomorrow after it; the company end of day counts', PL.whenFromChip('eod', at(10, 0)).hm === '17:00' && PL.whenFromChip('eod', at(10, 0)).ymd === '2026-12-21'
    && PL.whenFromChip('eod', at(17, 30)).ymd === '2026-12-22' && PL.whenFromChip('eod', at(10, 0), '18:00').hm === '18:00');
  ok('Tonight is 8 PM; Tomorrow AM is 9 AM tomorrow', PL.whenFromChip('tonight', at(10, 0)).hm === '20:00' && JSON.stringify(PL.whenFromChip('tmam', at(10, 0))) === JSON.stringify({ ymd: '2026-12-22', hm: '09:00' }));
  ok('a time already gone today is refused; a later one is fine', PL.dueTimeProblem('2026-12-21', '09:00', '2026-12-21', '10:00') !== '' && PL.dueTimeProblem('2026-12-21', '11:00', '2026-12-21', '10:00') === ''
    && PL.dueTimeProblem('2026-12-22', '09:00', '2026-12-21', '10:00') === '' && PL.dueTimeProblem('2026-12-21', 'x', '2026-12-21', '10:00') !== '');
  const p = { kind: 'promise', promiseKind: 'callback', dueDate: '2026-12-21', dueBy: '17:00', done: false };
  ok('late: past its time today, or past its day', !PL.isLate(p, '2026-12-21', '16:59') && PL.isLate(p, '2026-12-21', '17:00') && PL.isLate(Object.assign({}, p, { dueBy: null, dueDate: '2026-12-20' }), '2026-12-21', '08:00'));
  ok('a waiting item is never late', !PL.isLate({ kind: 'promise', promiseKind: 'waiting', dueDate: '2026-12-01', done: false }, '2026-12-21', '10:00'));
  ok('the row says the time', PL.describe(p, '2026-12-21', '10:00') === 'Call back - due by 5 PM' && PL.describe(p, '2026-12-21', '17:05') === 'Call back - late, was due by 5 PM'
    && PL.hmLabel('09:30') === '9:30 AM' && PL.hmLabel('12:00') === '12 PM');

  console.log('\n3. callCenterAction');
  function fakeDb(seed) {
    const docs = new Map(Object.entries(seed));
    const mk = (pth) => ({
      id: pth.split('/').pop(), path: pth,
      get: async () => ({ exists: docs.has(pth), data: () => docs.get(pth) }),
      set: async (v, o) => { docs.set(pth, o && o.merge ? Object.assign({}, docs.get(pth) || {}, v) : v); },
      create: async (v) => { if (docs.has(pth)) { const e = new Error('already exists'); e.code = 6; throw e; } docs.set(pth, v); },
      delete: async () => { docs.delete(pth); },
    });
    return { docs, doc: mk, collection: (n) => ({ doc: (id) => mk(n + '/' + id), where: () => ({ where: () => ({ get: async () => ({ docs: [] }) }), get: async () => ({ docs: [] }) }) }) };
  }
  const OWN = 'owner1';
  const promise = Object.assign(PL.buildTask({ kind: 'callback', todayYmd: '2026-12-21', uid: OWN, source: 'call' }), {});
  const seed = () => ({
    [COLLECTION + '/cube_UNFIL1']: { userId: OWN, companyId: 'co1', phoneDigits: '5135550199', status: 'noted', bucket: 'unknown', startedAtMs: 1, promise, promiseKind: 'callback' },
    [COLLECTION + '/cube_ADJUS1']: { userId: OWN, companyId: 'co1', phoneDigits: '5135550177', status: 'stored', bucket: 'unknown', startedAtMs: 1 },
    'leads/L1': { userId: OWN, companyId: 'co1', firstName: 'Dana', phone: '' },
  });
  const owner = { uid: OWN, token: {} };
  const callNow = Date.parse('2026-12-21T15:00:00Z');   // 10:00 ET
  const run = async (db, data) => { try { return { r: await callAction({ db, auth: owner, data, nowMs: callNow }) }; } catch (e) { return { e }; } };
  let db = fakeDb(seed());
  let x = await run(db, { id: 'cube_UNFIL1', action: 'handled', nothingOwed: true });
  ok('Nothing owed is recorded on the call', x.r && x.r.ok && db.docs.get(COLLECTION + '/cube_UNFIL1').nothingOwedAtMs === callNow, x.e && x.e.message);
  x = await run(db, { id: 'cube_UNFIL1', action: 'unhandled' });
  ok('...and cleared when it is reopened', db.docs.get(COLLECTION + '/cube_UNFIL1').nothingOwedAtMs === null);
  db = fakeDb(seed());
  await run(db, { id: 'cube_UNFIL1', action: 'handled', kept: true });
  let c = db.docs.get(COLLECTION + '/cube_UNFIL1');
  ok('Kept it closes the promise riding on the call', c.handledAtMs === callNow && c.promise.done === true && c.promise.outcome === 'kept');
  await run(db, { id: 'cube_UNFIL1', action: 'unhandled', reopenPromise: true });
  c = db.docs.get(COLLECTION + '/cube_UNFIL1');
  ok('...and its Undo opens it again', c.handledAtMs === null && c.promise.done === false && c.promise.outcome === null);
  db = fakeDb(seed());
  x = await run(db, { id: 'cube_UNFIL1', action: 'promiseMove', dueYmd: promise.dueDate, dueBy: '19:30' });
  c = db.docs.get(COLLECTION + '/cube_UNFIL1');
  ok('a new time on the same day is a move', x.r && x.r.ok && c.promise.dueBy === '19:30' && c.promise.dueDate === promise.dueDate, x.e && x.e.message);
  x = await run(db, { id: 'cube_UNFIL1', action: 'promiseMove', dueYmd: promise.dueDate, dueBy: '19:30' });
  ok('...the same day and time again is refused', !!x.e && x.e.code === 'invalid-argument');
  db = fakeDb(seed());
  x = await run(db, { id: 'cube_ADJUS1', action: 'attach', leadId: 'L1', only: true });
  ok('attach only: the call is filed on the claim', x.r && x.r.ok && x.r.only === true && db.docs.get(COLLECTION + '/cube_ADJUS1').leadId === 'L1', x.e && x.e.message);
  ok('...and the adjuster’s number is NOT added to the customer', !db.docs.get('leads/L1').phone && !db.docs.get('leads/L1').phoneDigits);

  console.log('\n4. Company call settings (J-043 item 9)');
  const CS = require(path.join(ROOT, 'docs', 'pro', 'js', 'call-settings.js'));
  const def = CS.normalize(null);
  ok('no doc → Joe\'s choices: every chip, 5 PM, the usual seven labels first', def.promiseChips.join() === PL.KIND_KEYS.join() && def.endOfDay === '17:00' && def.labelKinds.length === 7);
  ok('the settings chip list matches the promise logic chips', CS.PROMISE_KEYS.join() === PL.KIND_KEYS.join());
  const LGc = require(path.join(ROOT, 'docs', 'pro', 'js', 'contact-labels-logic.js'));
  ok('the settings label list matches the label logic kinds', CS.LABEL_KINDS.join() === LGc.KINDS.join() && CS.LABEL_PRIMARY.join() === LGc.PRIMARY_KINDS.join());
  const n = CS.normalize({ promiseChips: ['visit', 'bogus', 'visit', 'other'], endOfDay: '18:30', labelKinds: ['realtor', 'x'], labelPolicy: { realtor: 'quiet', sub: 'nope', y: 'hide' } });
  ok('normalize keeps known values only, once each', n.promiseChips.join() === 'visit,other' && n.endOfDay === '18:30' && n.labelKinds.join() === 'realtor' && JSON.stringify(n.labelPolicy) === '{"realtor":"quiet"}');
  ok('a bad end of day falls back to 5 PM', CS.normalize({ endOfDay: '7pm' }).endOfDay === '17:00');
  ok('toDoc refuses an empty chip list, no labels or no time', !!CS.toDoc({ promiseChips: [], labelKinds: ['customer'], endOfDay: '17:00' }, 'co', 'u').error
    && !!CS.toDoc({ promiseChips: ['callback'], labelKinds: [], endOfDay: '17:00' }, 'co', 'u').error && !!CS.toDoc({ promiseChips: ['callback'], labelKinds: ['customer'], endOfDay: '' }, 'co', 'u').error);
  const td = CS.toDoc({ promiseChips: ['callback'], labelKinds: ['customer'], endOfDay: '17:00', labelPolicy: { vendor_rep: 'hide' } }, 'co', 'u', 5);
  ok('toDoc writes only the keys the rules allow', Object.keys(td).sort().join() === 'companyId,endOfDay,labelKinds,labelPolicy,promiseChips,updatedAtMs,updatedBy' && td.updatedAtMs === 5);

  console.log('\n5. Wiring');
  const ui = read('docs/pro/js/promise-ui.js'), home = read('docs/pro/js/today-home.js'), cl = read('docs/pro/js/contact-labels.js');
  ok('the promise sheet offers When quick picks and a date + time', /PL\.WHEN_CHIPS\.forEach/.test(ui) && /type="time"/.test(ui));
  ok('Today puts overdue promises in their own top section', /section\('late', 'Overdue promises', pmLate\) \+ section\('appts'/.test(home));
  ok('the label sheet can link, create and pick a claim', /data-cl="link"/.test(cl) && /data-cl="create"/.test(cl) && /data-cl="claim"/.test(cl) && /only: \(oneCall === true\)/.test(cl));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})();
