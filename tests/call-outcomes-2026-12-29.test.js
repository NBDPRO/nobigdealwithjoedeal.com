/**
 * tests/call-outcomes-2026-12-29.test.js — one tap on a call says how it went
 * (functions/call-outcome-logic.js, callCenterAction `outcome`,
 * docs/pro/js/call-outcomes.js, flag callOutcomes). Invented names and 555 numbers.
 *
 * Run: node tests/call-outcomes-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const R = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(R, p), 'utf8');
const CO = require(path.join(R, 'functions', 'call-outcome-logic.js'));
const { callAction, COLLECTION } = require(path.join(R, 'functions', 'call-center.js'))._test;
const UI = require(path.join(R, 'docs', 'pro', 'js', 'call-outcomes.js'));

let passed = 0; const fails = [];
const ok = (n, c, d) => { if (c) { passed++; console.log('  ✓ ' + n); } else { fails.push(n); console.log('  ✗ ' + n + (d ? '\n      ' + d : '')); } };
const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v && v.seconds ? v.seconds * 1000 : Number(v) || 0);

function fakeDb(seed) {
  const docs = new Map(Object.entries(seed));
  const mk = (p) => ({ id: p.split('/').pop(), path: p,
    get: async () => ({ exists: docs.has(p), id: p.split('/').pop(), data: () => docs.get(p) }),
    set: async (v, o) => { docs.set(p, o && o.merge ? Object.assign({}, docs.get(p) || {}, v) : v); },
    delete: async () => { docs.delete(p); } });
  const q = () => ({ where: q, orderBy: q, limit: q, get: async () => ({ docs: [], size: 0, forEach() {} }) });
  return { docs, doc: mk, collection: (n) => Object.assign(q(), { doc: (id) => mk(n + '/' + id) }), collectionGroup: q };
}
const NOW = Date.parse('2026-10-01T15:00:00Z'), CALL_AT = NOW - 3600000;
const OWNER = { uid: 'owner1', token: {} };
const TW = 'twilio_CA' + 'a1b2c3d4'.repeat(4);
const base = (o) => Object.assign({ userId: 'owner1', companyId: 'co1', phoneDigits: '5135550100', status: 'stored', direction: 'outbound', startedAtMs: CALL_AT, leadId: 'L1' }, o);
const seed = (o) => Object.assign({
  [COLLECTION + '/cube_AAAAA1']: base(),
  'leads/L1': { userId: 'owner1', companyId: 'co1', firstName: 'Pat' },
}, o);
const run = async (db, data, auth) => { try { return { r: await callAction({ db, auth: auth || OWNER, data: Object.assign({ id: 'cube_AAAAA1', action: 'outcome' }, data), nowMs: NOW }) }; } catch (e) { return { e }; } };
const call = (db, id) => db.docs.get(COLLECTION + '/' + (id || 'cube_AAAAA1'));

(async () => {
  console.log('\n1. Saving an outcome');
  let db = fakeDb(seed());
  let x = await run(db, { outcome: 'talked' });
  ok('talked is saved with who and when', !x.e && call(db).callOutcome.kind === 'talked' && call(db).callOutcome.by === 'owner1' && call(db).callOutcome.atMs === NOW, x.e && x.e.message);
  ok('last contact becomes the time of the CALL, not of the tap', ms(db.docs.get('leads/L1').lastContactedAt) === CALL_AT && db.docs.get('leads/L1').lastContactType === 'call');
  ok('it does not mark the call handled, make a task or touch the stage', !call(db).handledAtMs && ![...db.docs.keys()].some((k) => k.includes('/tasks/')) && db.docs.get('leads/L1').stage === undefined);
  await run(db, { outcome: 'booked' });
  ok('tapping another replaces it', call(db).callOutcome.kind === 'booked');
  for (const o of ['', 'nope', undefined, '__proto__']) ok('refused: ' + JSON.stringify(o), ((await run(db, { outcome: o })).e || {}).code === 'invalid-argument');
  ok('a day of texts is refused', ((await run(fakeDb({ 'phone_text_days/txt_5135550100_20261001': base() }), { id: 'txt_5135550100_20261001', outcome: 'talked' })).e || {}).code === 'invalid-argument');

  console.log('\n2. Last contact');
  const L = { lastContactedAt: 0 };
  ok('never backwards', CO.contactAtMs({ lead: { lastContactedAt: CALL_AT + 1 }, call: base(), kind: 'talked' }) === 0);
  ok('a wrong number is not a contact', CO.contactAtMs({ lead: L, call: base(), kind: 'wrong_number' }) === 0);
  ok('a call out that nobody answered counts, as the Call button does', CO.contactAtMs({ lead: L, call: base(), kind: 'no_answer' }) === CALL_AT);
  ok('their call that nobody answered does not', CO.contactAtMs({ lead: L, call: base({ direction: 'inbound' }), kind: 'no_answer' }) === 0);
  db = fakeDb(seed({ 'leads/L1': { userId: 'other', companyId: 'co2' } }));
  await run(db, { outcome: 'talked' });
  ok('another company\'s customer is never stamped', db.docs.get('leads/L1').lastContactedAt === undefined && call(db).callOutcome.kind === 'talked');

  console.log('\n3. Call back');
  db = fakeDb(seed());
  x = await run(db, { outcome: 'callback', dueYmd: '2026-10-05' });
  const t = db.docs.get('leads/L1/tasks/promise-cube_AAAAA1');
  ok('makes the usual "Call back" task on that day', !x.e && t && t.promiseKind === 'callback' && t.dueDate === '2026-10-05' && t.text === 'Call back' && t.done === false, x.e && x.e.message);
  ok('and says so to the screen', x.r.on === 'task' && x.r.handled === true && call(db).callOutcome.dueYmd === '2026-10-05');
  await run(db, { outcome: 'callback', dueYmd: '2026-10-07' });
  ok('a new day moves the same task', db.docs.get('leads/L1/tasks/promise-cube_AAAAA1').dueDate === '2026-10-07' && [...db.docs.keys()].filter((k) => k.includes('/tasks/promise-')).length === 1);
  db = fakeDb(seed({ 'leads/L1/tasks/promise-cube_AAAAA1': { kind: 'promise', promiseKind: 'estimate', text: 'Send estimate', dueDate: '2026-10-02', done: false } }));
  await run(db, { outcome: 'callback', dueYmd: '2026-10-05' });
  ok('another promise on the call is never written over', db.docs.get('leads/L1/tasks/promise-cube_AAAAA1').text === 'Send estimate' && db.docs.get('leads/L1/tasks/promise-cube_AAAAA1-1').promiseKind === 'callback');
  await run(db, { outcome: 'callback', dueYmd: '2026-10-06' });
  ok('and the second one moves too', db.docs.get('leads/L1/tasks/promise-cube_AAAAA1-1').dueDate === '2026-10-06' && !db.docs.has('leads/L1/tasks/promise-cube_AAAAA1-2'));
  for (const d of [undefined, '', '2026-09-30', 'tomorrow']) {
    db = fakeDb(seed());
    x = await run(db, { outcome: 'callback', dueYmd: d });
    ok('day ' + JSON.stringify(d) + ' refused, nothing saved', x.e && x.e.code === 'invalid-argument' && !call(db).callOutcome);
  }
  db = fakeDb({ [COLLECTION + '/cube_AAAAA1']: base({ leadId: null }) });
  x = await run(db, { outcome: 'callback', dueYmd: '2026-10-05' });
  ok('no customer: the promise rides on the call', !x.e && call(db).promise.promiseKind === 'callback' && call(db).followUpDate === '2026-10-05', x.e && x.e.message);
  db = fakeDb({ [COLLECTION + '/cube_AAAAA1']: base({ leadId: null, promise: { kind: 'promise', promiseKind: 'estimate', done: false } }) });
  ok('no customer and another promise: refused, not replaced', ((await run(db, { outcome: 'callback', dueYmd: '2026-10-05' })).e || {}).code === 'failed-precondition' && call(db).promise.promiseKind === 'estimate');
  db = fakeDb(seed({ [COLLECTION + '/' + TW]: base({ source: 'twilio_line', direction: 'inbound' }) }));
  x = await run(db, { id: TW, outcome: 'callback', dueYmd: '2026-10-05' });
  ok('a missed call on the business line makes the task too', !x.e && db.docs.get('leads/L1/tasks/promise-' + TW).dueDate === '2026-10-05', x.e && x.e.message);
  ok('but a plain promise on that row is still refused', ((await run(db, { id: TW, action: 'promise', kind: 'callback', dueYmd: '2026-10-05' })).e || {}).code === 'failed-precondition');
  ok('and a request cannot claim to come from an outcome', ((await run(db, { id: TW, action: 'promise', kind: 'callback', fromOutcome: true })).e || {}).code === 'failed-precondition');
  db = fakeDb({ [COLLECTION + '/thursday_abcdef12']: base({ source: 'thursday', thursdayCallId: 'abcdef12' }), 'leads/L1': { userId: 'owner1', companyId: 'co1' }, 'leads/L1/tasks/thursday-abcdef12': { dueDate: '2026-10-01', done: false } });
  x = await run(db, { id: 'thursday_abcdef12', outcome: 'callback', dueYmd: '2026-10-04' });
  ok('a Thursday call moves its own follow-up task', !x.e && db.docs.get('leads/L1/tasks/thursday-abcdef12').dueDate === '2026-10-04' && x.r.handled === false, x.e && x.e.message);

  console.log('\n4. Who may');
  for (const [n, a] of [['viewer', { uid: 'v', token: { role: 'viewer', companyId: 'co1' } }], ['a rep whose call it is not', { uid: 'r', token: { role: 'sales_rep', companyId: 'co1' } }], ['another company\'s manager', { uid: 'm', token: { role: 'manager', companyId: 'co2' } }]]) {
    db = fakeDb(seed());
    ok(n + ' refused', ((await run(db, { outcome: 'talked' }, a)).e || {}).code === 'permission-denied' && !call(db).callOutcome);
  }

  console.log('\n5. The screen');
  ok('the screen and the server know the same outcomes', UI.CHOICES.map((c) => c[0]).join() === CO.OUTCOMES.join());
  ok('the AI follow-up date only fills in the day', UI.startDay({ followUpDate: '2026-10-09' }, '2026-10-01') === '2026-10-09' && UI.startDay({ followUpDate: '2026-09-09' }, '2026-10-01') === '2026-10-02' && UI.startDay({}, '2026-12-31') === '2027-01-01');
  ok('saved text', UI.savedText({ kind: 'callback', dueYmd: '2026-10-05' }) === 'Call back Mon, Oct 5' && UI.savedText({ kind: 'zzz' }) === '' && UI.savedText(null) === '');
  const c1 = { id: 'cube_AAAAA1', userId: 'owner1', companyId: 'co1' };
  ok('viewer, texts, personal and merged calls get no buttons', !UI.canAct(c1, { role: 'viewer' }, 'owner1') && !UI.canAct(Object.assign({ channel: 'text' }, c1), {}, 'owner1') && !UI.canAct(Object.assign({ status: 'personal' }, c1), {}, 'owner1') && !UI.canAct(Object.assign({ mergedInto: 'x' }, c1), {}, 'owner1') && UI.canAct(c1, {}, 'owner1'));

  let flag = false, sent = [], answer = async () => ({ data: { ok: true, callOutcome: { kind: 'talked' }, lastContactedAtMs: 5 } });
  const on = {}, node = { innerHTML: '' };
  const w = { NBDFlags: { enabled: () => flag }, _userClaims: {}, auth: { currentUser: { uid: 'owner1' } }, _leads: [{ id: 'L1' }], CSS: { escape: (s) => s }, _functions: {},
    _httpsCallable: () => (d) => { sent.push(d); return answer(); }, dispatchEvent() {}, document: { addEventListener: (k, f) => { on[k] = f; }, querySelectorAll: () => [node] } };
  vm.runInNewContext(read('docs/pro/js/call-outcomes.js'), { window: w, CustomEvent: function () {}, console, Date, module: undefined });
  const cc = { id: 'cube_AAAAA1', userId: 'owner1', companyId: 'co1', leadId: 'L1', followUpDate: '2099-01-02', contactName: '<img src=x>' };
  ok('flag off: nothing is drawn', w.NBDCallOutcomes.row(cc) === '');
  flag = true;
  const html = w.NBDCallOutcomes.row(cc);
  ok('flag on: seven buttons, none chosen', (html.match(/data-co-act="pick"/g) || []).length === 7 && !/is-on/.test(html) && !/style=|onclick/.test(html));
  const tap = async (a) => { on.click({ target: { closest: () => ({ getAttribute: (k) => Object.assign({ 'data-co-id': 'cube_AAAAA1' }, a)[k] }) } }); await new Promise((r) => setTimeout(r, 5)); };
  await tap({ 'data-co-act': 'pick', 'data-co-kind': 'callback' });
  ok('Call back asks for the day first and saves nothing yet', sent.length === 0 && /type="date"/.test(node.innerHTML) && /value="2099-01-02"/.test(node.innerHTML));
  await tap({ 'data-co-act': 'pick', 'data-co-kind': 'talked' });
  ok('Talked saves in one tap', JSON.stringify(sent) === JSON.stringify([{ id: 'cube_AAAAA1', action: 'outcome', outcome: 'talked' }]) && /How it went: <b>Talked/.test(node.innerHTML), JSON.stringify(sent));
  ok('the board sees the new last contact', w._leads[0].lastContactedAt === 5);
  answer = async () => { throw new Error('Not <b>now</b>'); };
  await tap({ 'data-co-act': 'open' }); await tap({ 'data-co-act': 'pick', 'data-co-kind': 'booked' });
  ok('a failure says so, escaped, and keeps the old outcome', /Not &lt;b&gt;now/.test(node.innerHTML) && cc.callOutcome.kind === 'talked');

  console.log('\n6. Wiring');
  const dark = read('docs/pro/js/dark-features.js');
  ok('dashboard loads it only behind the flag', /callOutcomes: 'calloutcomes'/.test(dark) && !/call-outcomes\.js/.test(read('docs/pro/dashboard.html')) && !/call-outcomes\.js/.test(read('docs/pro/customer.html')));
  ok('customer page asks for it only behind the flag', /F\.enabled\('callOutcomes'\)/.test(read('docs/pro/js/customer-calls.js')));
  ok('no AI path writes callOutcome', (read('functions/call-center.js').match(/callOutcome\b/g) || []).length === 3 && !/callOutcome/.test(read('functions/call-center-logic.js')));

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { fails.forEach((f) => console.log(' - ' + f)); process.exit(1); }
})();
