/**
 * tests/bulk-expense-import-2026-12-27.test.js: the one-file cost import (flag bulkExpenseImport, J-085).
 *
 *   A. the rules (expense-import-logic.js): reading the file, sorting each row, the money
 *   B. the server (functions/expense-import.js): all rows or none, never twice, undo, one company at a time
 *   C. wiring: twins, flag off = the old import, voided rows leave every total
 *
 * Every customer, payee, amount and reference below is made up.
 * Section B runs on a small in-memory Firestore. With FIRESTORE_EMULATOR_HOST set (and
 * functions/node_modules installed) the same checks run on the real emulator instead:
 *   firebase emulators:exec --only firestore --project demo-nbd-import 'node tests/bulk-expense-import-2026-12-27.test.js'
 * Run: node tests/bulk-expense-import-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, extra) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); } }
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b }); }

const L = require('../functions/expense-import-logic.js');
const win = {};
vm.runInNewContext(read('docs/pro/js/expense-config.js'), { window: win });
const EC = win.ExpenseConfig;
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cfg = { paidFromKey: EC.paidFromKey, entryTypeKey: EC.entryTypeKey,
  categoryKey: (v) => { const h = words(v) && EC.CATEGORIES.find((c) => words(c.key) === words(v) || words(c.label) === words(v)); return h ? h.key : ''; } };

const HEAD = 'job,vendor,date,amount,category,paidFrom,entryType,costType,externalRef,relatedExternalRef,note\n';
const day = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10));
const LEADS = [
  { id: 'lead-pat', customerId: 'NBD-0001', firstName: 'Pat', lastName: 'Example', activeJobId: 'job1', createdAt: '2026-01-02' },
  { id: 'lead-twin1', customerId: 'NBD-0002', name: 'Twin Name' }, { id: 'lead-twin2', customerId: 'NBD-0003', name: 'Twin Name' },
  { id: 'lead-gone', customerId: 'NBD-0004', name: 'Gone Person', deleted: true },
  { id: 'lead-fee', customerId: 'NBD-0005', name: 'Fee Person', source: 'Sample Leads', leadCost: 51.5, createdAt: '2026-05-10' },
].map((l) => L.leadRow(l.id, l, day));
const saved = (id, o) => L.ledgerRow(id, Object.assign({ supplier: 'Sample Supply', amountCents: 10000, taxCents: 0, category: 'materials', costType: 'direct', date: '2026-03-10', paidFrom: 'business_debit_card' }, o), day);
function run(csv, o) {
  const p = L.parse((o && o.head ? '' : HEAD) + csv, cfg);
  if (p.error) return p;
  const res = L.classify(p.rows, Object.assign({ leads: LEADS, ledger: [], creditsOn: true, confirm: {} }, o));
  return { rows: p.rows, res, t: L.totals(p.rows, res), st: res.map((x) => x.status) };
}

console.log('A. THE FILE');
eq('money: every accepted spelling', ['25', '$1,234.50', '1234.5', '-25.00', '-$25.00', '($25.00)', '$-3'].map(L.parseMoney),
  [{ cents: 2500, negative: false }, { cents: 123450, negative: false }, { cents: 123450, negative: false }, { cents: 2500, negative: true }, { cents: 2500, negative: true }, { cents: 2500, negative: true }, { cents: 300, negative: true }]);
eq('money: three decimals, words, blanks and bad commas are refused', ['1.005', 'ten', '', '1,2,3', '--5', '1e3'].map(L.parseMoney), [null, null, null, null, null, null]);
ok('money never goes through a float (0.29, 1.15, 4.35)', L.parseMoney('0.29').cents === 29 && L.parseMoney('1.15').cents === 115 && L.parseMoney('4.35').cents === 435);
eq('dates: both forms, and an impossible day is refused', ['2026-03-01', '3/1/2026', '2026-02-31', '13/1/2026'].map(L.parseDate), ['2026-03-01', '2026-03-01', '', '']);
ok('a missing job column is fine; a missing date is not', !L.parse('date,amount,category,paidFrom\n2026-01-05,5,software,cash', cfg).error && /date/.test(L.parse('amount,category,paidFrom\n5,software,cash', cfg).error));
ok('501 rows are refused, 500 are read', /limit is 500/.test(L.parse('date,amount,category,paidFrom\n' + '2026-01-05,5,software,cash\n'.repeat(501), cfg).error) && L.parse('date,amount,category,paidFrom\n' + '2026-01-05,5,software,cash\n'.repeat(500), cfg).rows.length === 500);
{
  const crm = 'Date,Supplier,Category,Cost Type,Amount,Sales Tax,Job,Note,Source,Estimated,Schedule C (suggested),Paid From,Receipt Link,Entry Type,Related,Credit Ref,Reason\n';
  const r = run(crm + '2026-03-01,Sample Software,Software & Subscriptions,overhead,-30.00,-2.10,,,manual,,x,Personal card,,Credit / refund,,,\n2026-03-01,Sample Supply,Materials,direct,100,7,Pat Example,,manual,Yes,x,Cash,,Cost,,,', { head: true });
  ok("NBD Pro's own expense export loads: signed refund and tax come in once, positive", r.st[0] === 'ready' && r.rows[0].cents === 3000 && r.rows[0].taxCents === 210 && r.rows[0].entryType === 'credit' && r.t.netCents === -3210);
  ok('an estimated row is refused', r.st[1] === 'rejected' && /estimate/.test(r.res[1].reasons[0]));
  const g = run('Job (Tag Here),vendor,date,amount,CRM Category Key,category,paidFrom,Suggested Job (Unconfirmed),Bank Reference\n,Sample Supply,2026-03-01,$40.00,materials,Something else,cash,Pat Example,B-1', { head: true });
  ok('a suggested job is shown and never used', g.st[0] === 'review' && !g.res[0].lead && /Pat Example/.test(g.rows[0].hint) && g.rows[0].category === 'materials' && g.rows[0].ref === 'B-1');
}

console.log('A. WHICH ROWS ARE OVERHEAD');
{
  const r = run(['', '  ', 'General Overhead', 'general overhead', 'OVERHEAD'].map((j, i) => j + ',Sample Software,2026-03-03,' + (10 + i) + ',Software & Subscriptions,cash,,,,,').join('\n'));
  ok('blank, spaces, General Overhead, general overhead and OVERHEAD are all overhead with no job', r.res.every((o) => o.status === 'ready' && o.costType === 'overhead' && !o.lead));
  const u = run('Nobody Real,Sample Supply,2026-03-01,10,materials,cash,,,,,\nNobody Real,Sample Software,2026-03-01,10,software,cash,,,,,\nTwin Name,Sample Supply,2026-03-02,10,materials,cash,,,,,\nGone Person,Sample Supply,2026-03-03,10,materials,cash,,,,,');
  ok('an unknown, shared or deleted customer name waits; it is never overhead, even in an overhead category', u.st.every((s) => s === 'review') && u.res.every((o) => o.needs.job) && u.t.netCents === 0 && u.t.overheadCents === 0);
  const m = run(',Sample Supply,2026-03-01,10,materials,cash,,,,,\n,Sample Sub,2026-03-01,10,subcontractor,cash,,,,,\n,Sample Supply,2026-03-02,10,,cash,,,,,\n,Sample Supply,2026-03-03,10,gadgets,cash,,,,,');
  ok('materials or a sub with no job waits for one; a blank or unknown category is never guessed', m.st.every((s) => s === 'review') && m.res[2].needs.category && m.res[3].needs.category && m.t.netCents === 0);
  const c = run(',Sample Supply,2026-03-01,10,software,cash,,direct,,,\nPat Example,Sample Supply,2026-03-02,10,materials,cash,,overhead,,,\nOverhead,Sample Supply,2026-03-03,10,materials,cash,,,,,');
  ok('a cost type that disagrees with the job waits', c.st[0] === 'review' && c.st[1] === 'review');
  ok('saying Overhead on materials is allowed: it is overhead, not a job cost', c.st[2] === 'ready' && c.res[2].costType === 'overhead' && c.res[2].forced === true);
  const n = run('NBD-0001,Sample Supply,2026-03-01,10,materials,cash,,,,,\nPat Example,Sample Supply,2026-03-02,10,materials,cash,,,,,\nlead-pat,Sample Supply,2026-03-03,10,materials,cash,,,,,');
  ok('a customer number, a name and a lead id all find the job', n.res.every((o) => o.status === 'ready' && o.lead.id === 'lead-pat' && o.costType === 'direct'));
  const p = run(',Cash withdrawal (payee unknown),2026-03-01,500,insurance,atm,,,,,\nPat Example,,2026-03-01,500,subcontractor,cash,,,,,');
  ok('an unknown payee, or a sub with no name, waits', p.st.every((s) => s === 'review') && p.res.every((o) => o.needs.vendor));
}

console.log('A. REFUNDS');
{
  const r = run(',Sample Software,2026-03-10,-30.00,software,personal_card,,,,,\nPat Example,Sample Supply,2026-03-11,45,materials,cash,credit,,,,\n,Sample Software,2026-03-12,-5,software,cash,cost,,,,\n,Sample Software,2026-03-13,-7,software,cash,refund,,,,\n,Sample Software,2026-03-14,0,software,cash,,,,,');
  eq('negative = refund; credit stays positive; negative cost and zero are refused; a negative credit is not flipped twice', r.st, ['ready', 'ready', 'rejected', 'ready', 'rejected']);
  ok('the page is told a negative was read as a refund', /read as a refund/.test(r.res[0].notes[0]));
  eq('refunds bring the total down', [r.t.netCents, r.t.creditCents, r.rows[3].cents], [-8200, 8200, 700]);
  ok('refunds off: refused, never read as a cost', run(',Sample Software,2026-03-10,-30.00,software,cash,,,,,', { creditsOn: false }).st[0] === 'rejected');
  ok('a purchase and an equal refund the same day are two rows', run(',Sample Software,2026-03-10,30,software,cash,,,,,\n,Sample Software,2026-03-10,-30,software,cash,,,,,').st.join() === 'ready,ready');
  const big = run(',Sample Software,2026-03-10,30,software,cash,,,P1,,\n,Sample Software,2026-03-20,-40,software,cash,,,R1,P1,\n,Sample Software,2026-03-21,-5,software,cash,,,R2,NOPE,');
  ok('a refund bigger than its purchase is said; one with no purchase is said', /more than the purchase/.test(big.res[1].notes.join()) && /marked for review/.test(big.res[2].notes.join()) && big.st.join() === 'ready,ready,ready');
}

console.log('A. DUPLICATES');
{
  const one = ',"Sample Supply, LLC",2026-03-10,100,office_supplies,business_debit_card,,,,,';
  eq('already logged the same day, same way = duplicate', run(one, { ledger: [saved('a')] }).st, ['duplicate']);
  eq('already logged with no paid-from, or another one = check it', [run(one, { ledger: [saved('a', { paidFrom: '' })] }).st[0], run(one, { ledger: [saved('a', { paidFrom: 'cash' })] }).st[0]], ['possible', 'possible']);
  eq('the bank total matches a saved cost whose sales tax is stored apart', run(one, { ledger: [saved('a', { amountCents: 9350, taxCents: 650 })] }).st, ['duplicate']);
  eq('the bank posted it three days after the receipt = check it', run(one, { ledger: [saved('a', { date: '2026-03-07' })] }).st, ['possible']);
  eq('six days apart is another purchase', run(one, { ledger: [saved('a', { date: '2026-03-04' })] }).st, ['ready']);
  eq('a voided cost does not block a new one', run(one, { ledger: [saved('a', { deleted: true })] }).st, ['ready']);
  eq('one saved cost explains one row, not two', run(one + 'x\n' + one.replace(',,,,,', ',,,B2,,'), { ledger: [saved('a')] }).res.map((o) => o.status), ['duplicate', 'duplicate']);
  eq('paid two different ways = two costs', run(one + '\n' + one.replace('business_debit_card', 'personal_card')).st, ['ready', 'ready']);
  eq('the same line twice with no reference = the second is left out', run(one + '\n' + one).st, ['ready', 'duplicate']);
  eq('the same reference twice can never be saved, whatever is ticked', (() => { const r = run(one.replace(',,,,,', ',,,B1,,') + '\n,Other,2026-04-01,5,software,cash,,,b1,,', { confirm: { 3: ['ref', 'twin', 'match'] } }); return [r.st[1], r.res[1].final]; })(), ['duplicate', true]);
  const ads = Array.from({ length: 14 }, (_, i) => ',Sample Ads,2026-04-02,3.00,marketing,business_debit_card,,,AD-' + i + ',,').join('\n');
  const a = run(ads);
  ok('14 identical charges with their own references: one is ready, 13 are one question', a.st.filter((s) => s === 'ready').length === 1 && a.st.filter((s) => s === 'repeat').length === 13 && new Set(a.res.map((o) => o.group)).size === 1);
  const yes = {}; a.res.forEach((o) => { if (o.ask.length) yes[o.line] = o.ask; });
  const b = run(ads, { confirm: yes });
  ok('one yes: all 14 are ready', b.t.ready === 14 && b.t.netCents === 4200);
  const again = run(ads, { confirm: yes, ledger: Array.from({ length: 14 }, (_, i) => saved('x' + i, { supplier: 'Sample Ads', amountCents: 300, category: 'marketing', costType: 'overhead', date: '2026-04-02', source: 'import', importBatchId: 'b', externalRef: 'AD-' + i })) });
  ok('loaded again after that, yes or not: nothing is ready', again.t.ready === 0 && again.res.every((o) => o.final));
  ok('a yes to one question does not answer a new one', run(one, { confirm: { 2: ['flag'] }, ledger: [saved('a')] }).st[0] === 'duplicate');
  eq('a lead fee already on a customer card, and a bigger monthly bill logged by hand = check it', [
    run('Overhead,Sample Leads,2026-05-11,51.50,lead_acquisition,cash,,,,,').st[0],
    run(',Sample Leads,2026-06-11,9,marketing,cash,,,,,', { ledger: [saved('m', { supplier: 'Sample Leads', amountCents: 40000, category: 'marketing', date: '2026-06-30' })] }).st[0]], ['possible', 'possible']);
  ok('a row the file itself marks for a check is not ready until a yes or a job', (() => {
    const h = 'job,vendor,date,amount,category,paidFrom,Review Reason\n';
    return run(h + ',Sample Phone,2026-03-01,20,phone_internet,personal_card,confirm business use', { head: true }).st[0] === 'possible' && run(h + 'Overhead,Sample Phone,2026-03-01,20,phone_internet,personal_card,confirm business use', { head: true }).st[0] === 'ready';
  })());
  // 4111... is the public test number every card processor documents.
  ok('a full card number anywhere in the row refuses it; a long bank reference does not', run(',X,2026-03-01,5,software,cash,,,,,card 4111 1111 1111 ' + '1111').st[0] === 'rejected' && run(',X,2026-03-01,5,software,cash,,,20260301000123456789,,ref').st[0] === 'ready');
}

// -- B. the server ----------------------------------------------------------
const EMU = !!process.env.FIRESTORE_EMULATOR_HOST;
const World = require('./lib/expense-import-world.js');
const W = { db: null, logs: [], flags: { bulkExpenseImport: true, costCredits: true } }, logs = W.logs;
let db;
if (EMU) {
  const nm = path.join(ROOT, 'functions/node_modules/');
  require(nm + 'firebase-admin/lib/app').initializeApp({ projectId: 'demo-nbd-import' });
  db = require(nm + 'firebase-admin/lib/firestore').getFirestore();
} else db = W.db = World.fakeDb();
const S = World.loadServer(W);
const Zone = require('../functions/leaderboard-aggregate-logic.js');
const at = (ymd) => new Date(Zone.dayStartMs(ymd, 'America/New_York'));

async function put(p, d) { await db.doc(p).set(d); }
async function all(company) { return (await db.collection('expenses').where('companyId', '==', company).get()).docs.map((d) => Object.assign({ id: d.id }, d.data())); }
const liveNet = (rows) => rows.filter((e) => e.deleted !== true).reduce((s, e) => s + EC.signedCents(e), 0);
const call = (uid, claims, data) => S.expenseImport({ auth: { uid, token: claims }, data });
/** What the page does: sort against what it can see, then send every readable row plus the lines to save. */
async function payload(csv, o) {
  const p = L.parse(HEAD + csv, cfg), who = (o && o.company) || 'joe', ymd = (v) => (v ? Zone.ymdInZone(v.toMillis ? v.toMillis() : +new Date(v), 'America/New_York') : '');
  const leads = (await db.collection('leads').where('companyId', '==', who).get()).docs.map((d) => L.leadRow(d.id, d.data(), ymd));
  const ledger = (o && o.blind ? [] : await all(who)).map((e) => L.ledgerRow(e.id, e, ymd));
  let confirm = {};
  let res = L.classify(p.rows, { leads, ledger, creditsOn: true, confirm });
  if (o && o.yes) { res.forEach((x) => { if (x.ask.length) confirm[x.line] = x.ask; }); res = L.classify(p.rows, { leads, ledger, creditsOn: true, confirm }); }
  const t = L.totals(p.rows, res);
  return { action: 'commit', batchId: (o && o.batch) || 'batch-' + Math.random().toString(36).slice(2).padEnd(14, '0'), fileName: 'made-up.csv', confirm, rows: p.rows.filter((r) => !r.errors.length),
    take: res.filter((x) => x.status === 'ready').map((x) => x.line), expect: { count: t.ready, netCents: t.netCents }, _t: t };
}
const joe = (d) => call('joe', {}, d);
async function code(p) { try { await p; return 'none'; } catch (e) { return e.code; } }

(async function () {
  console.log('B. THE SERVER' + (EMU ? ' (Firestore emulator)' : ''));
  await put('leads/lead-pat', { companyId: 'joe', userId: 'joe', customerId: 'NBD-0001', name: 'Pat Example', activeJobId: 'job1' });
  await put('leads/lead-other', { companyId: 'rival', userId: 'rival', customerId: 'NBD-0009', name: 'Rival Customer' });
  await put('expenses/hand1', { companyId: 'joe', userId: 'joe', supplier: 'Sample Insurance', amountCents: 12000, taxCents: 0, category: 'insurance', costType: 'overhead', paidFrom: 'check', date: at('2026-02-01'), source: 'manual' });
  await put('expenses/rival1', { companyId: 'rival', userId: 'rival', supplier: 'Sample Software', amountCents: 3000, taxCents: 0, category: 'software', costType: 'overhead', paidFrom: 'cash', date: at('2026-03-03'), source: 'manual' });

  // 154 overhead rows and 253 job rows in one file, the size the import was asked to take.
  const big = [];
  for (let i = 0; i < 154; i++) big.push((i % 3 ? '' : 'General Overhead') + ',Sample Software ' + i + ',2026-' + String(1 + (i % 12)).padStart(2, '0') + '-05,' + (10 + i / 100).toFixed(2) + ',software,business_debit_card,,,OH-' + i + ',,');
  for (let i = 0; i < 253; i++) big.push('NBD-0001,Sample Supply ' + i + ',2026-' + String(1 + (i % 12)).padStart(2, '0') + '-17,' + (i % 50 === 7 ? '-' : '') + (20 + i / 100).toFixed(2) + ',materials,personal_card,,,JB-' + i + ',,');
  const file = big.join('\n');
  const first = await payload(file);
  ok('407 rows: the preview has all of them ready', first._t.ready === 407 && first._t.overheadRows === 154 && first._t.creditRows > 0);
  const before = liveNet(await all('joe'));
  const [x, y] = await Promise.all([joe(first), joe(await payload(file))]);
  const winner = x.saved ? x : y, loser = x.saved ? y : x;
  ok('the same file saved from two screens at once: one saves, the other saves nothing', winner.saved && !loser.saved && loser.changed && loser.count === 0, { x: x.saved, y: y.saved });
  let rows = await all('joe');
  ok('407 costs were added, and the total moved by exactly the preview total', rows.length === 408 && liveNet(rows) - before === first._t.netCents);
  const oh = rows.find((e) => e.externalRef === 'OH-1'), jb = rows.find((e) => e.externalRef === 'JB-7');
  ok('an overhead cost is stored like the form stores one: no job, overhead, import, how it was paid', oh.leadId === null && oh.jobId === null && oh.costType === 'overhead' && oh.source === 'import' && oh.paidFrom === 'business_debit_card' && oh.userId === 'joe' && oh.amountCents === 1001);
  ok('a job refund is stored positive, as a credit, on the job', jb.leadId === 'lead-pat' && jb.jobId === 'job1' && jb.entryType === 'credit' && jb.amountCents > 0 && jb.costType === 'direct');
  ok('the date is midnight in the company zone, so no month shifts', Zone.ymdInZone(oh.date.toMillis(), 'America/New_York') === '2026-02-05' && oh.date.toMillis() === +at('2026-02-05'));
  const doneId = x.saved ? first.batchId : null;
  if (doneId) { const r = await joe(first); ok('a double click or a retry after a timeout answers with the first result', r.saved && r.replay && r.count === 407); }
  const re = await payload(file);
  ok('loaded again: nothing is ready, so nothing can be saved', re._t.ready === 0 && (await code(joe(re))) === 'invalid-argument');
  const forced = await joe(await payload(file, { blind: true }));
  ok('a page that claims every row is new is refused by the server', forced.changed && forced.count === 0 && (await all('joe')).length === 408 && forced.rows.every((r) => r.final));

  const hand = await payload(',Sample Insurance,2026-02-01,120,insurance,check,,,,,\n,Sample Insurance,2026-02-01,121,insurance,check,,,,,', { blind: true });
  const h = await joe(hand);
  ok('a cost typed by hand is caught on the server, and the good row waits too (all or none)', h.changed && h.rows[0].status === 'duplicate' && h.rows[1].status === 'ready' && (await all('joe')).length === 408);
  const cheat = await payload('Nobody Real,Sample Supply,2026-03-01,77,materials,cash,,,,,\nRival Customer,Sample Supply,2026-03-02,78,materials,cash,,,,,');
  const ch = await joe(Object.assign(cheat, { take: [2, 3], expect: { count: 2, netCents: 15500 } }));
  ok("an unknown job, or another company's customer, can't be saved even if the page asks", ch.changed && ch.rows.every((r) => r.status === 'review') && (await all('joe')).length === 408);
  ok('an amount that is not whole cents is refused', (await joe({ action: 'commit', batchId: 'batch-cents-000000', take: [2], expect: { count: 1, netCents: 10.5 }, rows: [{ line: 2, vendor: 'X', date: '2026-03-01', cents: 10.5, category: 'software', paidFrom: 'cash', entryType: 'cost' }] })).changed === true);

  const link = await joe(await payload(',Sample Tools,2026-07-09,-15,tools_small_equipment,cash,,,RF-1,BUY-1,\n,Sample Tools,2026-07-01,60,tools_small_equipment,cash,,,BUY-1,,\n,Sample Tools,2026-07-20,-4,tools_small_equipment,cash,,,RF-2,MISSING,'));
  rows = await all('joe');
  const buy = rows.find((e) => e.externalRef === 'BUY-1');
  ok('a refund listed above its purchase still links to it; one with no purchase is marked for review', link.saved && rows.find((e) => e.externalRef === 'RF-1').relatedExpenseId === buy.id && rows.find((e) => e.externalRef === 'RF-2').needsReview === true);

  const ads = Array.from({ length: 14 }, (_, i) => ',Sample Ads,2026-08-02,3.00,marketing,business_debit_card,,,AD-' + i + ',,').join('\n');
  const noYes = await payload(ads), withYes = await payload(ads, { yes: true });
  ok('without the yes only 1 of 14 same-day charges is sent', noYes.take.length === 1);
  const adSave = await joe(withYes);
  ok('with one yes all 14 are saved, and it is on record', adSave.saved && adSave.count === 14 && (await all('joe')).filter((e) => e.supplier === 'Sample Ads').length === 14 && (await db.doc('expenseImports/joe_' + withYes.batchId).get()).data().confirmedLines.length === 13);

  // Undo.
  const kept = liveNet(await all('joe')), n = (await all('joe')).length;
  const un = await joe({ action: 'undo', batchId: withYes.batchId });
  rows = await all('joe');
  ok('undo takes the 14 out of every total and deletes nothing', un.count === 14 && rows.length === n && liveNet(rows) === kept - 4200 && rows.filter((e) => e.deleted === true).every((e) => e.editLog[0].what === 'void' && e.editLog[0].by === 'joe'));
  ok('a second undo does nothing', (await joe({ action: 'undo', batchId: withYes.batchId })).replay === true && liveNet(await all('joe')) === kept - 4200);
  const back = await joe(await payload(ads, { yes: true }));
  rows = await all('joe');
  ok('after an undo the same file can be loaded again, on the same records, with the history kept', back.saved && rows.length === n && liveNet(rows) === kept && rows.find((e) => e.externalRef === 'AD-3').editLog.length === 2);

  // One company at a time.
  ok("another company's identical cost is not a duplicate, and is untouched", (await joe(await payload(',Sample Software,2026-03-03,30,software,cash,,,,,'))).saved && (await all('rival')).length === 1);
  ok("another company can't undo Joe's import", (await code(call('rival', {}, { action: 'undo', batchId: withYes.batchId }))) === 'not-found');
  ok('past imports list only your own', (await joe({ action: 'list' })).imports.length >= 4 && (await call('rival', {}, { action: 'list' })).imports.length === 0);
  eq('a rep, a manager and a viewer are refused; a company admin is not', [await code(call('rep', { companyId: 'joe', role: 'sales_rep' }, { action: 'list' })), await code(call('mgr', { companyId: 'joe', role: 'manager' }, { action: 'list' })), await code(call('v', { companyId: 'joe', role: 'viewer' }, { action: 'list' })), await code(call('adm', { companyId: 'joe', role: 'company_admin' }, { action: 'list' }))], ['permission-denied', 'permission-denied', 'permission-denied', 'none']);
  W.flags = {};
  ok('flag off: the server refuses', (await code(joe({ action: 'list' }))) === 'failed-precondition');
  ok('nothing about a payee, customer or amount is logged', logs.length > 5 && !/Sample|Pat|\d{4,}/.test(logs.join(' ').replace(/"count":\d+/g, '')));

  console.log('C. WIRING');
  // The dashboard's nbdConfirm (standalone-compat.js) takes the text first and prints an object as "[object Object]".
  const askLine = read('docs/pro/js/expense-import.js').match(/^  const ask = .*$/m)[0], seen = [];
  vm.runInNewContext('(() => {' + askLine + '\nask({ title: "Save 2 costs?", message: "$5.00 in total.", confirmText: "Save them", cancelText: "Not yet" }); })()',
    { window: { nbdConfirm: (msg, labels) => { seen.push(msg, labels); return Promise.resolve(false); } }, Promise });
  eq('the save and undo questions reach the dialog as words', seen, ['Save 2 costs?\n\n$5.00 in total.', { confirmText: 'Save them', cancelText: 'Not yet' }]);
  ok('the two copies of the rules are byte-identical', read('functions/expense-import-logic.js') === read('docs/pro/js/expense-import-logic.js'));
  eq('categories match ExpenseConfig, type for type', Object.keys(L.CATEGORY_TYPE).sort().map((k) => k + ':' + L.CATEGORY_TYPE[k]), EC.CATEGORIES.map((c) => c.key + ':' + c.costType).sort());
  eq('ways to pay match ExpenseConfig', L.PAID_FROM.slice().sort(), EC.PAID_FROM.map((p) => p.key).sort());
  const ex = read('docs/pro/js/expenses.js'), ui = read('docs/pro/js/expense-import.js');
  ok('flag off: the old import still opens', /if \(bulkImport\(\)\) openBulkImport\(\); else openImport\(\);/.test(ex) && /enabled\('bulkExpenseImport'\)/.test(ex));
  ok('the page writes no expense itself', !/addDoc|setDoc|updateDoc|deleteDoc/.test(ui));
  ok('the server call needs App Check', S.expenseImport.opts.enforceAppCheck === true);
  const O = require('../functions/monthly-overhead-logic.js');
  const e = (o) => Object.assign({ companyId: 'joe', costType: 'overhead', category: 'software', amountCents: 500, date: '2026-11-15T17:00:00Z' }, o);
  ok('the monthly overhead email leaves out a voided cost', O.summarizeOverhead([e(), e({ deleted: true })], '2026-11', '2026-10').get('joe').totalCents === 500);
  ok('the source table and the customer page leave out a voided cost', /if \(e && e\.deleted === true\) return;/.test(read('docs/pro/js/lead-source-roi.js')) && /e\.deleted === true \|\| e\.costType !== 'direct'/.test(read('docs/pro/js/customer-jobs.js')));

  console.log('\n' + (failed ? '✗' : '✓') + ' bulk expense import: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
