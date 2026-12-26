/**
 * tests/call-link-by-number-2026-12-26.test.js — a call that came in before its
 * customer was in NBD Pro links once the number is on the customer
 * (functions/call-center.js linkWaitingCalls + onLeadNumberWrite), a call-forwarding
 * line never links anything but the call in hand, and "Looks like X" stops naming a
 * customer with a different last name. In-memory Firestore; names and numbers are
 * invented (555).
 *
 * Run: node tests/call-link-by-number-2026-12-26.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const FN = path.join(__dirname, '..', 'functions');
const L = require(path.join(FN, 'call-center-logic.js'));
const M = require(path.join(FN, 'call-center.js'));
const { callAction, runTranscribe, setDeps, linkWaitingCalls, OWNER, COLLECTION, CONFIG } = M._test;
const SCRIPT = require(path.join(__dirname, '..', 'scripts', 'link-waiting-calls.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}

function fakeDb(seed) {
  const docs = new Map(Object.entries(seed || {}));
  const hooks = {};
  const mk = (p) => ({
    id: p.split('/').pop(), path: p,
    get: async () => ({ exists: docs.has(p), id: p.split('/').pop(), data: () => docs.get(p) }),
    set: async (v, o) => { if (hooks.set) hooks.set(p, v); docs.set(p, o && o.merge ? Object.assign({}, docs.get(p) || {}, v) : v); },
    create: async (v) => { if (docs.has(p)) { const e = new Error('already exists'); e.code = 6; throw e; } docs.set(p, v); },
  });
  const query = (name, filters, lim) => ({
    where: (f, op, v) => query(name, filters.concat([[f, op, v]]), lim),
    orderBy: () => query(name, filters, lim),
    limit: (n) => query(name, filters, n),
    get: async () => {
      const depth = name.split('/').length + 1;
      const rows = [...docs.entries()].filter(([k, v]) => k.startsWith(name + '/') && k.split('/').length === depth
        && filters.every(([f, op, val]) => Object.prototype.hasOwnProperty.call(v, f) && (op === '==' ? v[f] === val : v[f] >= val)))
        .sort((a, b) => (b[1].startedAtMs || 0) - (a[1].startedAtMs || 0)).slice(0, lim || 1e9)
        .map(([k, v]) => ({ id: k.split('/')[depth - 1], ref: mk(k), exists: true, data: () => v }));
      return { docs: rows, size: rows.length, forEach: (fn) => rows.forEach(fn) };
    },
  });
  const collection = (n) => Object.assign(query(n, [], null), {
    doc: (id) => Object.assign(mk(n + '/' + id), { collection: (sub) => collection(n + '/' + id + '/' + sub) }),
    add: async (v) => { docs.set(n + '/auto' + docs.size, v); },
  });
  return {
    docs, hooks, doc: mk, collection,
    getAll: async (...refs) => Promise.all(refs.map((r) => r.get())),
    runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, v, o) => r.set(v, o) }),
    batch: () => { const ops = []; return { set: (ref, v, o) => ops.push(() => ref.set(v, o)), commit: async () => { for (const f of ops) await f(); } }; },
  };
}

const NOW = Date.parse('2026-12-26T15:00:00Z');
const DAY = 86400e3;
const NUM = '5135550140';
const promise = (text, extra) => Object.assign({ who: 'jo', text, due: '2026-12-27' }, extra);
const call = (extra) => Object.assign({ userId: OWNER, companyId: OWNER, phoneDigits: NUM, contactName: '', bucket: 'unknown', leadId: null, status: 'noted', startedAtMs: NOW - 2 * DAY, direction: 'inbound', summary: 'Wants a gutter quote.', promises: [promise('Send the gutter quote')], followUpDate: null, urgent: false }, extra);
const lead = (extra) => Object.assign({ userId: OWNER, companyId: OWNER, firstName: 'Pat', lastName: 'Example', phone: '(513) 555-0140' }, extra);
const C = (id) => COLLECTION + '/' + id;
const link = (db, leadId, extra) => linkWaitingCalls(Object.assign({ db, leadId, lead: db.docs.get('leads/' + leadId), numbers: L.leadNumbers(db.docs.get('leads/' + leadId)), nowMs: NOW }, extra));
const left = (db, id) => db.docs.get(C(id)).leadId === null;

(async () => {
  console.log('\n1. Which numbers a lead write adds');
  const add = (b, a) => JSON.stringify(L.addedNumbers(b, a));
  ok('a new lead: its numbers', add(null, lead()) === JSON.stringify([NUM]));
  ok('the same number written another way, or any other edit → none', add(lead(), lead({ phone: '+1 513-555-0140', phoneDigits: NUM, stage: 'won' })) === '[]');
  ok('a second number added → that one', add(lead(), lead({ altPhone: '513-555-0141' })) === JSON.stringify(['5135550141']));
  ok('deleted or gone → none; restored → its numbers again', add(lead(), lead({ deleted: true, altPhone: '5135550141' })) === '[]' && add(lead(), null) === '[]' && add(lead({ deleted: true }), lead()) === JSON.stringify([NUM]));

  console.log('\n2. The customer is added after the call');
  let db = fakeDb({ 'leads/L1': lead(), 'leads/L2': lead({ phone: '5135550199' }),
    [C('a')]: call(), [C('b')]: call({ startedAtMs: NOW - 40 * DAY }), [C('short')]: call({ status: 'short', promises: [] }),
    [C('else')]: call({ phoneDigits: '5135550199' }), [C('onL2')]: call({ leadId: 'L2' }), [C('co2')]: call({ userId: 'x', companyId: 'co2' }) });
  let r = await link(db, 'L1', { live: false });
  ok('a dry run counts and writes nothing', r.linked === 3 && left(db, 'a') && !db.docs.has('leads/L1/activity/cube-a'), JSON.stringify(r));
  r = await link(db, 'L1');
  const a = db.docs.get(C('a'));
  ok('every waiting call from the number links', r.linked === 3 && ['a', 'b', 'short'].every((k) => db.docs.get(C(k)).leadId === 'L1') && a.bucket === 'customer', JSON.stringify(r));
  ok('…not marked as filed by a person, so Call Brief still asks', !a.attachedBy && !a.attachedAtMs && a.linkedByNumberAtMs === NOW);
  ok('…with its timeline entry and the task for the open promise', !!db.docs.get('leads/L1/activity/cube-a') && !!db.docs.get('leads/L1/tasks/cube-a') && db.docs.get('leads/L1/tasks/cube-a').done === false);
  ok('…an old call gets the timeline entry and no overdue task', !!db.docs.get('leads/L1/activity/cube-b') && !db.docs.has('leads/L1/tasks/cube-b'));
  ok('the promise moves from "No customer on file" to the customer', L.collectSweepItems({ calls: [Object.assign({ id: 'a' }, a)], tasksByCallId: { a: { done: false, dueDate: '2026-12-26' } }, nowMs: NOW, todayYmd: '2026-12-26' })[0].kind === 'due');
  ok('the customer knows about the newest call', db.docs.get('leads/L1').lastContactType === 'call');
  ok('another number, another customer\'s call and another company\'s call are untouched', left(db, 'else') && db.docs.get(C('onL2')).leadId === 'L2' && left(db, 'co2'));
  ok('running again finds nothing', (await link(db, 'L1')).linked === 0);

  console.log('\n3. When the number alone does not prove it');
  db = fakeDb({ 'leads/L1': lead(), 'leads/L2': lead({ firstName: 'Lee', phone: '', altPhone: '513.555.0140' }), [C('a')]: call() });
  r = await link(db, 'L1');
  ok('two customers share the number → nobody', left(db, 'a') && r.held.shared === 1, JSON.stringify(r));
  db.docs.set('leads/L2', lead({ phone: '5135550140', deleted: true }));
  ok('…a deleted one does not count', (await link(db, 'L1')).linked === 1);
  for (const [kind, links] of [['sub', false], ['supplier', false], ['personal', false], ['customer', true]]) {
    db = fakeDb({ 'leads/L1': lead(), ['companies/' + OWNER + '/contact_labels/' + NUM]: { kind }, [C('a')]: call() });
    await link(db, 'L1');
    ok('labeled ' + kind + ' → ' + (links ? 'links' : 'stays'), left(db, 'a') === !links);
  }
  const crowd = (n) => Object.fromEntries(['Avery', 'Morgan', 'Quinn', 'Robin', 'Lee'].slice(0, n).map((f, i) => [C('cube_FWD0' + i), call({ callerFacts: { name: f + ' Sample' } })]));
  db = fakeDb(Object.assign({ 'leads/L1': lead() }, crowd(5)));
  r = await link(db, 'L1');
  ok('a call-forwarding line (many callers) → nobody', left(db, 'cube_FWD00') && r.held.relay === 5, JSON.stringify(r));
  db = fakeDb(Object.assign({ 'leads/L1': lead() }, crowd(2), { [C('w5')]: call({ callerFacts: { name: 'Ms. Averie Sampel' } }) }));
  ok('…a couple whose names are heard three ways is not one', (await link(db, 'L1')).linked === 3);
  db = fakeDb({ 'leads/L1': lead(), [C('p')]: call({ status: 'personal' }), [C('own')]: call({ promise: { kind: 'promise' } }), [C('z')]: call({ snoozeUntilYmd: '2026-12-30' }), [C('z2')]: call({ snoozeUntilYmd: '2026-12-20' }), [C('thursday_x1')]: call({ source: 'thursday' }) });
  await link(db, 'L1');
  ok('personal, a promise or snooze Joe set, and a Thursday call stay; a past snooze links', ['p', 'own', 'z', 'thursday_x1'].every((k) => left(db, k)) && !left(db, 'z2'));

  console.log('\n4. What is already dealt with makes no task');
  db = fakeDb({ 'leads/L1': lead(), [C('h')]: call({ handledAtMs: NOW - DAY }), [C('k')]: call({ promises: [promise('Send it', { keptAtMs: 1 })], followUpDate: '2026-12-27' }) });
  await link(db, 'L1');
  ok('a handled call and one whose promise was kept link with no task', !left(db, 'h') && !left(db, 'k') && !db.docs.has('leads/L1/tasks/cube-h') && !db.docs.has('leads/L1/tasks/cube-k') && db.docs.has('leads/L1/activity/cube-h'));

  console.log('\n5. Races and failures');
  db = fakeDb({ 'leads/L1': lead(), 'leads/L2': lead({ phone: '' }), [C('a')]: call() });
  const tx = db.runTransaction;
  db.runTransaction = async (fn) => { db.docs.get(C('a')).leadId = 'L2'; return tx(fn); };
  r = await link(db, 'L1');
  ok('filed on someone else a moment before → left there', r.linked === 0 && db.docs.get(C('a')).leadId === 'L2' && !db.docs.has('leads/L1/activity/cube-a'));
  db = fakeDb({ 'leads/L1': lead(), [C('a')]: call() });
  db.hooks.set = (p) => { if (/activity/.test(p)) throw new Error('unavailable'); };
  r = await link(db, 'L1');
  ok('the timeline write fails → the call goes back to waiting', left(db, 'a') && db.docs.get(C('a')).bucket === 'unknown' && r.held.failed === 1 && r.linked === 0, JSON.stringify(r));
  db = fakeDb({ [CONFIG]: {}, 'leads/L1': lead(), [C('q')]: call({ status: 'stored', storagePath: 'calls/x.m4a', sizeBytes: 4e5, summary: null, promises: [] }) });
  setDeps({
    transcribe: async () => { await link(db, 'L1'); return { text: 'Please quote the gutters.', durationSec: 60 }; },
    notes: async () => ({ call_type: 'customer', summary: 'Gutter quote.', promises: [{ who: 'jo', text: 'Send the quote', due: '2026-12-27' }], follow_up_date: null, urgent: false }),
  });
  r = await runTranscribe({ db, bucket: { file: () => ({ download: async () => [Buffer.from('x')] }) }, live: true, nowMs: NOW });
  ok('linked while its recording was being read → still gets its timeline entry and task', db.docs.get(C('q')).leadId === 'L1' && !!db.docs.get('leads/L1/activity/cube-q') && !!db.docs.get('leads/L1/tasks/cube-q'), JSON.stringify(r));

  console.log('\n6. "File on X" for one call from a forwarding line');
  db = fakeDb(Object.assign({ 'leads/L3': lead({ phone: '' }) }, crowd(5)));
  const act = await callAction({ db, auth: { uid: OWNER, token: {} }, data: { id: 'cube_FWD00', action: 'attach', leadId: 'L3' }, nowMs: NOW });
  ok('files that call only, and never puts the line\'s number on the customer', act.ok && act.phoneAdded === false && !left(db, 'cube_FWD00') && ['cube_FWD01', 'cube_FWD02', 'cube_FWD03', 'cube_FWD04'].every((k) => left(db, k)) && !db.docs.get('leads/L3').phone && !db.docs.get('leads/L3').altPhone, JSON.stringify(act));

  console.log('\n7. "Looks like X"');
  const TT = (id, f, l, extra) => Object.assign({ id, firstName: f, lastName: l, source: 'Thumbtack' }, extra);
  const sug = (c, leads) => L.suggestLeadForCall(Object.assign({ leadId: null, contactName: '', summary: '', transcript: '' }, c), leads, { bySound: true });
  const chen = [TT('t1', 'John', 'Chen')];
  ok('the phone says "John Carter", the lead is John Chen → no guess', sug({ contactName: 'John Carter' }, chen) === null);
  ok('…"John C" is still him, and so is a lead known only as "John C"', !!sug({ contactName: 'John C roof' }, chen) && !!sug({ contactName: 'John Carter' }, [TT('t2', 'John', 'C')]));
  ok('…and a misspelled last name still finds the lead', (sug({ contactName: 'Dana Marko' }, [TT('t3', 'Dana', 'Marco')]) || {}).leadId === 't3');
  const kat = TT('k1', 'Kathryn', 'Marsh', { address: 'Mason, OH 45040' });
  ok('a Thumbtack customer whose name was heard another way is suggested', (sug({ callerFacts: { name: 'Catherine Marsh' } }, [kat]) || {}).leadId === 'k1');
  ok('…not when they gave another town, or two leads sound the same, or the lead is not from Thumbtack',
    sug({ callerFacts: { name: 'Catherine Marsh', town: 'Florence' } }, [kat]) === null
    && sug({ callerFacts: { name: 'Catherine Marsh' } }, [kat, { id: 'k2', firstName: 'Katherine', lastName: 'Marsh', source: 'Website' }]) === null
    && sug({ callerFacts: { name: 'Catherine Marsh' } }, [Object.assign({}, kat, { source: 'Website' })]) === null);
  ok('…nor on a first name alone, or a different last name', sug({ callerFacts: { name: 'Catherine' } }, [kat]) === null && sug({ callerFacts: { name: 'Catherine Moss' } }, [kat]) === null);
  ok('…and only the Call Center asks for it: visit capture deletes a recording on a do-not-record match', L.suggestLeadForCall({ leadId: null, callerFacts: { name: 'Catherine Marsh' } }, [kat]) === null);
  ok('older checks are redone', L.SUGGEST_RULES_VERSION >= 4);

  console.log('\n8. The trigger and the one-off script');
  const cc = fs.readFileSync(path.join(FN, 'call-center.js'), 'utf8');
  ok('a direct export on leads/{leadId} that index.js exports', /^exports\.onLeadNumberWrite = onDocumentWritten\(\s*\{ document: 'leads\/\{leadId\}'/m.test(cc) && /exports\.onLeadNumberWrite = require\('\.\/call-center'\)\.onLeadNumberWrite;/.test(fs.readFileSync(path.join(FN, 'index.js'), 'utf8')));
  ok('the script is a dry run unless told --apply', SCRIPT.parseArgs([]).apply === false && SCRIPT.parseArgs(['--apply']).apply === true);
  db = fakeDb({ 'leads/L1': lead(), 'leads/L4': lead({ phone: '5135550177' }), [C('a')]: call(), [C('b')]: call({ phoneDigits: '5135550177' }) });
  const lines = [];
  let s = await SCRIPT.run({ db, args: { apply: false }, nowMs: NOW, log: (x) => lines.push(x) });
  ok('dry run: counts, no writes, no names or numbers printed', s.counts.calls === 2 && s.counts.withCalls === 2 && left(db, 'a') && !/555|Pat|Example/.test(lines.join('\n')), JSON.stringify(s));
  s = await SCRIPT.run({ db, args: { apply: true }, nowMs: NOW, log: () => {} });
  ok('--apply links them', s.counts.calls === 2 && db.docs.get(C('b')).leadId === 'L4');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
