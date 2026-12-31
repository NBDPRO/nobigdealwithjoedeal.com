/**
 * tests/job-crew-pay-2026-12-31.test.js
 *
 * "Who's going?" and "Who went, and what did you pay?" (flag jobCrewPay): the pure rules in docs/pro/js/job-crew-pay-logic.js
 * and the screens' HTML in docs/pro/js/job-crew-pay.js. Made-up people and amounts. Zero deps.
 * The rules file: tests/firestore-rules.sub-jobs.test.js. The clicks: tests/job-crew-pay-ui-2026-12-31.test.js.
 * Run: node tests/job-crew-pay-2026-12-31.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const G = require('../docs/pro/js/job-crew-pay-logic.js');
const SP = require('../docs/pro/js/sub-payments-logic.js');
const UI = require('../docs/pro/js/job-crew-pay.js');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' : ' + JSON.stringify(detail) : '')); }
}
const form = (o) => Object.assign({ subId: 'marco', name: 'Marco', basis: 'day', full: 1, half: 0, fullRate: '200', halfRate: '', qty: '', rate: '', adjKind: '', adj: '', note: '' }, o);
const line = (o) => { const c = G.cleanLine(form(o)); if (c.error) throw new Error(c.error); return c.line; };
const roster = [{ id: 'marco', name: 'Marco' }, { id: 'dee', name: 'Dee' }, { id: 'hill', name: 'Hilltop Crew LLC' }];
const day = (n) => new Date(2026, 11, n);
const pay = (o) => Object.assign({ id: 'p1', category: 'subcontractor', costType: 'direct', supplier: 'Marco', subId: 'marco', amountCents: 20000, taxCents: 0, leadId: 'birch', date: day(10), userId: 'u1' }, o);

console.log('A. what a person earns');
ok('a full day', line().payCents === 20000 && G.sayLine(line()) === '1 full day');
const mix = line({ full: 2, half: 1, halfRate: '120.50' });
ok('full and half days at their own rates', mix.payCents === 52050 && G.sayLine(mix) === '2 full days and 1 half day', mix);
ok('per square keeps decimals and whole cents', line({ basis: 'sq', qty: '24.33', rate: '70' }).payCents === 170310);
ok('per foot', line({ basis: 'ft', qty: '120', rate: '4' }).payCents === 48000 && G.sayLine(line({ basis: 'ft', qty: '120', rate: '4' })) === '120 ft at $4');
ok('a set price', line({ basis: 'job', rate: '1,500' }).payCents === 150000);
ok('extra work and materials add, a take-off subtracts', line({ adjKind: 'extra', adj: '50' }).payCents === 25000 && line({ adjKind: 'materials', adj: '18.75' }).payCents === 21875 && line({ adjKind: 'off', adj: '50' }).payCents === 15000);
ok('every line is whole cents', [mix, line({ basis: 'sq', qty: '3.33', rate: '33.33' })].every((l) => Number.isInteger(l.payCents)));
[['no days', { full: 0 }], ['a day with no pay', { fullRate: '' }], ['no pay', { basis: 'job', rate: '' }], ['no squares', { basis: 'sq', rate: '70' }], ['squares that are words', { basis: 'sq', rate: '70', qty: 'lots' }], ['"Other" that says nothing', { basis: 'other', rate: '50' }],
  ['no way to be paid', { basis: '' }], ['a take-off bigger than the pay', { adjKind: 'off', adj: '500' }], ['an extra with no amount', { adjKind: 'extra' }], ['a made-up reason', { adjKind: 'bonus', adj: '5' }], ['a tax ID in the note', { note: 'ssn 123-45-6789' }], ['a pay over the cap', { basis: 'job', rate: '1000000' }]]
  .forEach(([n, o]) => { const c = G.cleanLine(form(o)); ok('refused: ' + n, !!c.error && !c.line && (/Marco/.test(c.error)), c); });
ok('the same person twice, and more than twelve, are refused', /twice/.test(G.cleanLines([form(), form()]).error) && !!G.cleanLines(Array.from({ length: 13 }, (_, i) => form({ subId: 's' + i }))).error);
ok('a saved line opens as it was typed', JSON.stringify(G.cleanLine(G.formOf(mix)).line) === JSON.stringify(mix) && JSON.stringify(G.cleanLine(G.formOf(line({ basis: 'sq', qty: 24, rate: '70', adjKind: 'off', adj: '10' }))).line) === JSON.stringify(line({ basis: 'sq', qty: 24, rate: '70', adjKind: 'off', adj: '10' })));

console.log('B. what it starts with');
const blank = G.blankForm({ id: 'dee', name: 'Dee' }, null, { fullCents: 21000, halfCents: 13000 }, 24);
ok('a new person: one full day at the company’s own private day rates', blank.basis === 'day' && blank.full === 1 && blank.fullRate === '210' && blank.halfRate === '130');
ok('no rate anywhere: left empty, never made up', G.blankForm({ id: 'dee', name: 'Dee' }, null, null).fullRate === '');
ok('last time’s way of being paid comes back, with this job’s squares', (() => { const f = G.blankForm({ id: 'hill', name: 'Hilltop' }, { basis: 'sq', rateCents: 7000 }, null, 24); return f.basis === 'sq' && f.rate === '70' && f.qty === 24; })());
ok('a set price for one job is not offered on the next', G.blankForm({ id: 'hill', name: 'H' }, { basis: 'job', rateCents: 0 }, null).rate === '');
ok('it remembers a change and nothing when it is the same', G.rememberOf(line(), { basis: 'day', fullCents: 20000 }) === null && G.rememberOf(line({ fullRate: '220' }), { basis: 'day', fullCents: 20000, halfCents: 12000 }).halfCents === 12000 && G.rememberOf(line({ basis: 'job', rate: '900' }), {}).rateCents === 0);

console.log('C. the job in money');
const rec = { planState: 'people', plan: [line(), line({ subId: 'dee', name: 'Dee' })], didState: 'people', did: [line({ full: 2 })], log: [], rev: 2 };
const rows = [pay(), pay({ id: 'm', category: 'materials', supplier: 'Sample Supply', subId: null, amountCents: 50000 }), pay({ id: 'v', deleted: true }), pay({ id: 'x', supplier: 'Someone Else', subId: null, amountCents: 3000 }), pay({ id: 'lead', category: 'lead_acquisition', amountCents: 9900 }), pay({ id: 'oh', costType: 'overhead', amountCents: 7000 })];
const st = G.standing(rec, rows, roster, 200000);
const marco = st.people.find((p) => p.subId === 'marco');
ok('owed is what they earned minus what was paid', marco.earnedCents === 40000 && marco.paidCents === 20000 && marco.owedCents === 20000 && st.owedCents === 20000, marco);
ok('labor counts pay that is still owed', marco.costCents === 40000 && st.laborCents === 43000, st.laborCents);
ok('left = price, minus labor, minus the other direct costs', st.otherCents === 50000 && st.leftCents === 200000 - 43000 - 50000, st);
ok('a crossed out payment, a lead fee and overhead are not in it', st.paidCents === 23000);
ok('paid more than earned: labor is what was paid, nothing is owed', (() => { const s = G.standing({ didState: 'people', did: [line()] }, [pay({ amountCents: 25000 })], roster, 0); return s.laborCents === 25000 && s.owedCents === 0; })());
ok('before anyone says who went, what is left is not shown', G.standing({ planState: 'people', plan: [line()] }, rows, roster, 200000).leftCents === null && G.standing(null, [], roster, 200000).leftCents === null);
ok('just me: no labor, and what is left shows', G.standing({ didState: 'none', did: [] }, [], roster, 200000).leftCents === 200000);
ok('a payee spelled another way is the same person', G.standing(null, [pay({ supplier: 'Hilltop Crew', subId: undefined })], roster, 0).people[0].subId === 'hill');
const back = G.standing({ didState: 'people', did: [line()] }, [pay(), pay({ id: 'c', entryType: 'credit', amountCents: 5000 })], roster, 0);
ok('money they gave back lowers the labor, and isn’t owed to them again', back.owedCents === 0 && back.laborCents === line().payCents - 5000, back);
ok('a guess is not a payment', !G.isLaborPayment(pay({ estimated: true })));
const ids = ['j1', 'j2'];
ok('two jobs: a cost with no job, or a job they no longer have, belongs to the first one', G.rowsForJob([pay({ jobId: 'j2' }), pay({ jobId: null }), pay({ jobId: 'gone' })], 'j2', ids).length === 1 && G.rowsForJob([pay({ jobId: 'j2' }), pay({ jobId: null }), pay({ jobId: 'gone' })], 'j1', ids).length === 2 && G.rowsForJob([pay({ jobId: null }), pay({ jobId: 'x' })], 'j1', []).length === 2);
ok('one record per job, by the same rule', G.docIdFor('birch', null) === 'birch' && G.docIdFor('birch', 'j2') === 'birch__j2' && G.pick([{ id: 'birch', jobId: null }], 'j1', ids).id === 'birch' && G.pick([{ id: 'birch', jobId: null }], 'j2', ids) === null && G.pick([{ id: 'birch', jobId: null }], 'j1', []) === null);
const merged = [{ id: 'marco', name: 'Marco', active: false }, { id: 'ruiz', name: 'Marco Ruiz', aliases: ['Marco'] }];
ok('two roster entries combined into one: the pay is counted once', (() => { const s = G.standing({ didState: 'people', did: [line()] }, [pay({ supplier: 'Marco Ruiz', subId: 'ruiz' })], merged, 0); return s.people.length === 1 && s.laborCents === 20000 && s.owedCents === 0; })());

console.log('D. a payment');
const mk = (o) => G.paymentFields(Object.assign({ name: 'Marco', subId: 'marco', amount: '200', how: 'cash', date: '2026-12-10', today: '2026-12-31', note: '', leadId: 'birch', jobId: 'j1', roster: roster }, o));
const f1 = mk({ how: 'check', checkNo: '2210', proofPaths: ['receipts/u1/sub-proofs/1_0_check.jpg', 'https://x/?token=1'] }).fields;
ok('it is an ordinary cost row, on this job', f1.category === 'subcontractor' && f1.costType === 'direct' && f1.leadId === 'birch' && f1.jobId === 'j1' && f1.subId === 'marco' && f1.amountCents === 20000 && f1.taxCents === 0 && f1.paymentMethod === 'check' && f1.checkNumber === '2210');
ok('only a private path is kept for a photo', f1.proofPaths.length === 1);
ok('a card says which card, in the words the rules allow', (() => { const f = mk({ how: 'card', card: 'business_debit_card' }).fields; return f.paymentMethod === 'other' && f.paidFrom === 'business_debit_card'; })() && !!mk({ how: 'card' }).error);
ok('no amount, no way, a day still to come: refused', !!mk({ amount: '' }).error && !!mk({ how: '' }).error && !!mk({ date: '2027-01-01' }).error && !!mk({ date: '-' }).error);

console.log('E. a payment you may already have');
const near = (o, r) => G.alreadyThere(Object.assign({ rows: r || [pay({ leadId: 'cedar' })], roster: roster, subId: 'marco', cents: 20000, date: '2026-12-13', owedCents: 0 }, o));
ok('same person, same amount, within five days, on any job', near().id === 'p1');
ok('six days apart is another payment', near({ date: '2026-12-16' }) === null);
ok('another amount or another person is another payment', near({ cents: 20001 }) === null && near({ subId: 'dee' }) === null);
ok('quiet when this job still owes them that much', near({ owedCents: 20000 }) === null);
ok('but one with no job yet is always asked about', near({ owedCents: 20000 }, [pay({ leadId: null })]).id === 'p1');
ok('a name typed almost the same is asked about', near({ name: 'Marco', owedCents: 20000 }, [pay({ supplier: 'Marco R', subId: undefined, leadId: 'birch' })]).id === 'p1');
ok('a crossed out one is not asked about', near({}, [pay({ leadId: 'cedar', deleted: true })]) === null);

console.log('F. when it asks');
const at = (r, j, hour) => G.dueOf(r, Object.assign({ stage: 'crew_scheduled', lost: false, start: '2026-12-10', end: '2026-12-11' }, j), { today: '2026-12-10', hour: hour === undefined ? 9 : hour }).ask;
ok('scheduled and nobody picked: who is going', at(null) === 'before');
ok('a plan is there: quiet until the work is over', at({ planState: 'people' }) === '' && at({ planState: 'none' }) === '');
ok('the evening of the last day, and any day after: who went', at({ planState: 'people' }, { end: '2026-12-10' }, 16) === '' && at({ planState: 'people' }, { end: '2026-12-10' }, 17) === 'after' && at(null, { end: '2026-12-09' }) === 'after');
ok('a finished job with no dates: who went', at(null, { stage: 'closed', start: '', end: '' }) === 'after' && at(null, { stage: 'new', start: '', end: '' }) === '');
ok('answered, or a lost job: nothing', at({ didState: 'none' }, { end: '2026-12-01' }) === '' && at(null, { lost: true }) === '');
ok('"Ask me later" is quiet until its day', G.dueOf({ askOn: '2026-12-11' }, { stage: '', end: '2026-12-09' }, { today: '2026-12-10', hour: 9 }).later === true && G.dueOf({ askOn: '2026-12-10' }, { stage: '', end: '2026-12-09' }, { today: '2026-12-10', hour: 9 }).later === false);

console.log('G. insurance that has ended');
ok('ended, or ends before the job does: not for new work', G.insuranceStop({ insuranceExpiry: '2026-12-01' }, '', '2026-12-10') !== '' && G.insuranceStop({ wcExpiry: '2026-12-01' }, '', '2026-12-10') !== '' && /before this job is finished/.test(G.insuranceStop({ insuranceExpiry: '2026-12-10' }, '2026-12-11', '2026-12-10')));
ok('current, none on file, or exempt: fine', G.insuranceStop({ insuranceExpiry: '2027-12-01' }, '2026-12-11', '2026-12-10') === '' && G.insuranceStop({}, '2026-12-11', '2026-12-10') === '' && G.insuranceStop({ wcExpiry: '2026-12-01', wcExempt: true }, '', '2026-12-10') === '');

console.log('H. what is kept when it changes');
const who = { uid: 'u1', now: 5, leadId: 'birch', jobId: 'j1' };
const r1 = G.next(null, { plan: [line()] }, who);
ok('the first answer is not a change', r1.rev === 1 && r1.log.length === 0 && r1.planState === 'people' && r1.jobId === 'j1');
const r2 = G.next(r1, { did: [line({ full: 2 })] }, who), r3 = G.next(r2, { did: [line({ full: 1, half: 1, halfRate: '120' }), line({ subId: 'dee', name: 'Dee' })] }, who);
ok('a change keeps the old value and who changed it', r3.rev === 3 && r3.log.length === 2 && r3.log[0].what === 'Marco changed from 2 full days ($400) to 1 full day and 1 half day ($320)' && r3.log[0].by === 'u1' && /added Dee/.test(r3.log[1].what), r3.log);
const r4 = G.next(r3, { did: 'none' }, who);
ok('just me after all: everyone taken off is written down', r4.didState === 'none' && r4.did.length === 0 && r4.log.length === 5 && /took Marco off/.test(r4.log[2].what));
ok('later: nothing is answered, the count goes up', (() => { const l = G.next(G.next(null, { askOn: '2027-01-01' }, who), { askOn: '2027-01-02' }, who); return l.skips === 2 && l.askOn === '2027-01-02' && !l.didState; })());
ok('the log never gets shorter and stops at its limit', G.next(Object.assign({}, r4, { log: Array(G.MAX_LOG).fill({ at: 1, by: 'u', what: 'x' }) }), { did: [line()] }, who).log.length === G.MAX_LOG);

console.log('I. the screens');
const view = (o) => { const r = o.rec || null; return UI.panelHtml(Object.assign({ rec: r, job: { stage: '', lost: false, start: '2026-12-10', end: '2026-12-11' }, now: { today: '2026-12-10', hour: 9 }, stand: G.standing(r, o.rows || [], roster, 200000), priceCents: 200000, uid: 'u1', voiding: null }, o)); };
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('before: the question and three ways to answer', /Who’s going\?/.test(view({})) && /Just me, no crew/.test(view({})) && /Ask me later/.test(view({})));
ok('no answer yet: labor is said to be missing, and no profit', /Labor is missing until you say who went/.test(view({ rows: [pay()] })) && !/Left after/.test(view({ rows: [pay()] })));
const done = view({ rec: rec, rows: rows });
ok('after: earned, paid, owed and what is left', /you still owe \$200/.test(text(done)) && /Left after those, before overhead \(53% of the price\) \$1,070/.test(text(done)) && /Didn’t go/.test(text(done)), text(done));
ok('no other cost logged: it says what is left can read too high', /read too high/.test(view({ rec: rec })) && !/read too high/.test(done));
ok('only your own payments can be crossed out', /data-jcp="void"/.test(view({ rec: rec, rows: [pay()] })) && !/data-jcp="void"/.test(view({ rec: rec, rows: [pay({ userId: 'u2' })] })));
const sh = { mode: 'did', lines: [Object.assign(form(), { went: '1', how: 'check', now: '200', date: '2026-12-10', files: [{ name: '<b>check</b>.jpg' }], paidCents: 0, owedCents: 0 })], today: '2026-12-31', err: '' };
const folk = [{ id: 'marco', name: 'Marco', stop: '' }, { id: 'dee', name: '<img src=x>', stop: G.insuranceStop({ insuranceExpiry: '2026-01-01' }, '', '2026-12-10') }];
const sheet = UI.sheetHtml(sh, folk, 200000, false);
ok('names, file names and notes are escaped', !/<b>check/.test(sheet) && !/<img src=x>/.test(sheet) && !/<img src=x>/.test(view({ rows: [pay({ subId: null, supplier: 'Q', note: '<img src=x>' })] })));
ok('someone whose insurance ended: not pickable before, pickable after', /data-id="dee"[^>]*disabled/.test(UI.sheetHtml(Object.assign({}, sh, { mode: 'plan' }), folk, 0, false)) && !/data-id="dee"[^>]*disabled/.test(sheet));
ok('the running total and its share of the price', /Labor \$200, 10% of the \$2,000 price/.test(sheet));
ok('no inline handler, style or script in any screen', ![sheet, done, UI.sheetHtml(Object.assign({}, sh, { mode: 'pay' }), folk, 0, true)].some((h) => /\son\w+=|style=|<script/i.test(h)));

const cutOf = (t, o) => G.splitOf(t, o), oak = { leadId: 'oak', jobId: 'k1', name: 'Oak', amount: '200' };
ok('one payment over jobs: the parts add up to it', cutOf('500', [oak]).here === 30000 && cutOf('500', [oak]).parts[0].cents === 20000 && cutOf('500', []).here === 50000 && cutOf('100.10', [Object.assign({}, oak, { amount: '33.37' })]).here === 6673);
ok('no job picked, no amount, or nothing left here: refused', [[{ name: 'x', amount: '5' }], [Object.assign({}, oak, { amount: '' })], [Object.assign({}, oak, { amount: '500' })], [Object.assign({}, oak, { amount: '600' })]].every((o) => !!cutOf('500', o).error));
ok('the whole amount is what a repeat is checked against', !!G.alreadyThere({ rows: [pay({ amountCents: 20000, splitCents: 50000, leadId: 'oak' })], roster: [{ id: 'marco', name: 'Marco' }], subId: 'marco', name: 'Marco', cents: 50000, date: '2026-12-10', owedCents: 0 }));

const EI = require('../docs/pro/js/expense-import-logic.js'), halves = [30000, 20000].map((c, i) => pay({ id: 's' + i, amountCents: c, splitId: 'sp_1', splitCents: 50000, date: '2026-12-10', leadId: 'l' + i }));
const look = (rows) => EI.classify([Object.assign(Object.fromEntries(Object.keys(EI.LIMIT).map((k) => [k, ''])), { line: 2, date: '2026-12-10', vendor: 'Marco', entryType: 'cost', costType: '', job: 'overhead', cents: 50000, taxCents: 0, category: 'subcontractor', paidFrom: 'other', errors: [] })], { ledger: rows.map((e) => EI.ledgerRow(e.id, e, (d) => d)), leads: [] })[0];
ok('a bank line for the whole payment finds its parts, instead of adding it again', look(halves).matched === true && !look(halves.map((e) => Object.assign({}, e, { splitCents: 0 }))).matched, look(halves));

console.log('J. where it is, and where it is not');
const words = ['job-crew-pay.js', 'job-crew-pay-logic.js'].map((f) => read('docs/pro/js/' + f)).join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
const readers = [].concat(...['functions', 'docs/pro/js'].map((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js') && !f.startsWith('job-crew-pay') && /'jobCrewPay'|'\/jobCrewPay'|'crewPeople'/.test(read(d + '/' + f)))));
// The payment forms and Expenses ask the same switch before they load pay-photos.js; none of them reads who went or anyone's pay.
const forms = ['cash-payouts.js', 'expenses.js', 'invoice-pipeline.js'];
ok('on the server only the math and a merge of two customers read it, and one screen file loads this', readers.filter((f) => forms.indexOf(f) === -1).sort().join() === 'crew-pay-owed.js,customer-merge.js,production.js', readers);
ok('the payment forms never read the pay records', !forms.some((f) => /NBDJobCrewPay|crewPeople|'jobCrewPay'\s*[,)]\s*(?:,|window\.where)|collection\([^)]*jobCrewPay/.test(read('docs/pro/js/' + f))));
ok('no lasting link to a photo, no photo reader, nothing sent or paid', !/getDownloadURL|token=|claudeProxy|httpsCallable|fetch\(|sms:|mailto:/.test(words));
ok('no word that decides what someone is, and no pay amount in the code', !/employee|payroll|\bwages?\b|our team|in-house|\$\d/i.test(words));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
