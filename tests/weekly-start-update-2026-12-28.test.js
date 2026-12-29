/**
 * tests/weekly-start-update-2026-12-28.test.js: the weekly note for customers who signed and are waiting for work to
 * start (docs/pro/js/weekly-start-update.js, flag weeklyStartUpdate). The rules only; the screen has its own suite,
 * weekly-start-update-ui-2026-12-28.test.js. Every customer is made up.
 *
 * Run: node tests/weekly-start-update-2026-12-28.test.js
 */
'use strict';
const U = require('../docs/pro/js/weekly-start-update.js');
const { ok, section, done } = require('./lib/src-kit').suite('Weekly note for customers waiting to start, the rules');

const TODAY = '2027-03-10', NOW = Date.parse('2027-03-10T15:00:00Z'), CO = 'No Big Deal Home Solutions';
const days = (n) => new Date(NOW - n * 86400000).toISOString();
const job = (x) => Object.assign({ id: 'a', activeJobId: 'j1', stage: 'contract_signed', firstName: 'Pat', lastName: 'Example', phone: '513-555-0100', email: 'pat@example.com', trades: ['roofing'], contractSignedAt: days(20) }, x);
const build = (leads, o) => U.build([].concat(leads), Object.assign({ today: TODAY, now: NOW, orders: [], companyName: CO, signer: 'Joe Deal' }, o));
const note = (l, o) => { const r = build(l, o).due[0]; return r ? r.note : null; };
const order = (x) => Object.assign({ leadId: 'a', jobId: 'j1', store: 'QXO', status: 'ordered', orderedDate: '2027-03-01' }, x);

section('What the note says');
const MOVE = 'The planned start can change because of weather, materials, permits, safety or site access. If it changes, I will let you know as soon as I can.', PLAN = 'This is a scheduling update only and does not change your signed contract.', END = PLAN + ' Questions? Just reply here.\n\nJoe Deal\n' + CO;
ok('a start day, as a plan', note(job({ scheduledDate: '2027-03-18' })) === 'Hi Pat, a quick update. Your roof is planned to start on Thursday, March 18. ' + MOVE + ' ' + END, note(job({ scheduledDate: '2027-03-18' })));
ok('a job of several days', /planned to start on Thursday, March 18, and to finish by Friday, March 19\./.test(note(job({ scheduledDate: '2027-03-18', scheduledEndDate: '2027-03-19' }))));
ok('a week with no day yet', note(job({ scheduledWeek: '2027-03-22' })).includes('Your roof is planned to start during the week of Monday, March 22. I will send you the planned day when it is set. ' + MOVE));
ok('no start day on file says so', note(job()) === 'Hi Pat, a quick update. My current schedule does not show a planned start day for your roof. I will send you the planned day when it is set. ' + END, note(job()));
ok('no note reads as a promised date, and every one says the contract stands', [{}, { scheduledDate: '2027-03-18' }, { scheduledWeek: '2027-03-22' }].every((x) => { const n = note(job(x)); return n.includes(PLAN) && !/on the schedule|exact day|right away|start day for your roof is/i.test(n); }));
ok('permit and materials, only when they are on the job card', /The permit is filed and the materials are ordered, with delivery expected on Monday, March 15\./.test(note(job({ scheduledDate: '2027-03-18', permitFiledAt: days(3) }), { orders: [order({ deliveryDate: '2027-03-15' })] })));
ok('delivered', /The materials have been delivered\./.test(note(job({ scheduledDate: '2027-03-18' }), { orders: [order({ status: 'delivered', deliveryDate: '2027-03-08' })] })));
const said = (orders, x) => (/ (The materials[^.]*\.)/.exec(note(job(Object.assign({ scheduledDate: '2027-03-18' }, x)), { orders })) || [])[1] || '';
ok('delivered only when every order is, whatever the stage says', said([order({ status: 'delivered' }), order()]) === 'The materials are ordered.' && said([order()], { stage: 'materials_delivered' }) === 'The materials are ordered.' && said([order({ status: 'delivered' }), order({ status: 'cancelled' })]) === 'The materials have been delivered.');
ok('ordered only when every order is placed, and a planned order gives no delivery day', said([order({ status: 'planned', orderedDate: '', deliveryDate: '2027-03-15' })], { stage: 'materials_ordered' }) === '' && said([order(), order({ status: 'planned', orderedDate: '' })]) === '');
ok('two different delivery days: neither is named', said([order({ deliveryDate: '2027-03-15' }), order({ deliveryDate: '2027-03-16' })]) === 'The materials are ordered.');
ok('no orders on file: the stage on the job card speaks', said([], { stage: 'materials_ordered' }) === 'The materials are ordered.' && said([], { stage: 'materials_delivered' }) === 'The materials have been delivered.' && said(null, { stage: 'materials_delivered' }) === '');
ok('a delivery day that passed, or lands after the start, is left out', ['2027-03-05', '2027-03-25'].every((d) => / The materials are ordered\. /.test(note(job({ scheduledDate: '2027-03-18' }), { orders: [order({ deliveryDate: d })] }))));
ok('another customer\'s order, another job\'s order and a cancelled one are not read', [order({ leadId: 'b' }), order({ jobId: 'j2' }), order({ status: 'cancelled' })].every((o) => !/materials/.test(note(job(), { orders: [o] }))));
ok('orders that did not load leave materials out', !/materials/.test(note(job(), { orders: null })));
ok('a permit marked not required is not called filed', !/permit/.test(note(job({ permitNotRequired: true, permitFiledAt: days(3) }))));
ok('the work is named by its trade', ['siding', 'gutters', 'roofing'].map((t) => /start day for your (\w+)\./.exec(note(job({ trades: [t] })))[1]).join() === 'siding,gutters,roof' && /your project/.test(note(job({ trades: ['roofing', 'gutters'] }))) && /your project/.test(note(job({ trades: null }))) && /Your gutters are planned/.test(note(job({ trades: ['gutters'], scheduledWeek: '2027-03-22' }))));
ok('NBD: the person, then the company, on two lines', note(job()).endsWith('Just reply here.\n\nJoe Deal\nNo Big Deal Home Solutions') && !/Owner/.test(note(job())));
ok('another company signs with its own name alone, or nothing when it has none', note(job(), { companyName: 'Sample Roofing', signer: '' }).endsWith('Just reply here.\n\nSample Roofing') && note(job(), { companyName: '', signer: '' }).endsWith('Just reply here.'));
ok('NBD\'s owner signs Joe Deal, whatever the account calls him, with or without the company claim', ['nbd', ''].every((companyId) => U.signerOf({ nbd: true, uid: 'nbd', companyId, name: 'Jonathan' }) === 'Joe Deal'));
ok('an NBD rep signs their own name, never an email address and never Joe', U.signerOf({ nbd: true, uid: 'rep', companyId: 'nbd', name: 'Sample Rep' }) === 'Sample Rep' && ['rep@example.com', '', null].every((name) => U.signerOf({ nbd: true, uid: 'rep', companyId: 'nbd', name }) === ''));
ok('no other company ever gets Joe\'s name', U.signerOf({ nbd: false, uid: 'x', companyId: 'x', name: 'Sample Owner' }) === '');
ok('no first name: no gap', /^Hi, a quick update\./.test(note(job({ firstName: '' }))));

section('The second note');
const facts = (x) => Object.assign({ start: '2027-03-18', week: '', permit: true, materials: 'ordered', delivery: '' }, x);
const told = (x, l) => job(Object.assign({ scheduledDate: '2027-03-18', permitFiledAt: days(30), startUpdate: { at: days(8), facts: facts(x) } }, l));
ok('nothing new: still planned, and no claim that nothing changed', note(told(), { orders: [order()] }) === 'Hi Pat, a quick update. Your roof is still planned to start on Thursday, March 18. ' + MOVE + ' ' + END, note(told(), { orders: [order()] }));
ok('a changed last day is not called still', /is now planned to start on Thursday, March 18, and to finish by Friday, March 19\./.test(note(told({}, { scheduledEndDate: '2027-03-19' }))) && /is still planned/.test(note(told({ end: '2027-03-19' }, { scheduledEndDate: '2027-03-19' }))));
ok('a moved day says now', /Your roof is now planned to start on Thursday, March 18\./.test(note(told({ start: '2027-03-15' }))));
ok('a week that became a day says now', /is now planned to start on Thursday, March 18/.test(note(told({ start: '', week: '2027-03-15' }))));
ok('the first day given after having none does not say now', /Your roof is planned to start on/.test(note(told({ start: '' }))));
ok('materials ordered since then are news', /The materials are ordered\./.test(note(told({ materials: '' }), { orders: [order()] })) && !/permit is filed/.test(note(told({ materials: '' }), { orders: [order()] })));

section('Who gets one');
const why = (l) => (build(l).left[0] || {}).why;
ok('signed and waiting, nobody else', ['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled'].every((stage) => build(job({ stage })).due.length === 1)
  && ['new', 'estimate_sent', 'install_in_progress', 'install_complete', 'closed', 'lost'].every((stage) => { const b = build(job({ stage })); return !b.due.length && !b.left.length && !b.fix.length; }));
ok('not a deleted, archived, lost or test record', [{ deleted: true }, { isDeleted: true }, { archived: true }, { _stageRole: 'lost' }, { e2eTestData: true }].every((x) => !build(job(x)).due.length));
ok('not someone who asked not to be contacted, however it is stored', [{ doNotContact: true }, { doNotContact: 'true' }, { dnc: 1 }].every((x) => !build(job(x)).due.length && why(job(x)) === 'asked not to be contacted'));
ok('not a job on hold, and back on the list once the hold ends', /^on hold until Mar 20$/.test(why(job({ snoozedUntil: '2027-03-20T16:00:00Z' }))) && build(job({ snoozedUntil: days(1) })).due.length === 1);
ok('someone who said STOP can still get an email, never a text', [{ smsOptedOut: true }, { doNotText: true }, { smsOptOut: 'yes' }, { tcpaConsent: false }].every((x) => { const r = build(job(x)).due[0]; return r.text === false && r.email === true; }));
ok('and with no email either, they are named as a call', why(job({ smsOptedOut: true, email: '' })) === 'no way to write to them here, so call them');
ok('unsubscribed from email: text only', build(job({ unsubscribed: true })).due[0].email === false);
ok('a start today or tomorrow belongs to Tomorrow\'s installs', ['2027-03-10', '2027-03-11'].every((d) => { const b = build(job({ scheduledDate: d })); return !b.due.length && !b.fix.length; }) && build(job({ scheduledDate: '2027-03-12' })).due.length === 1);
ok('a start day that has passed gets no note until it is fixed', build(job({ scheduledDate: '2027-03-09' })).fix.length === 1 && !build(job({ scheduledDate: '2027-03-09' })).due.length && build(job({ scheduledWeek: '2027-03-01' })).fix.length === 1 && build(job({ scheduledWeek: '2027-03-08' })).due.length === 1);

section('Once a week');
ok('seven quiet days', build(job({ lastContactedAt: days(6.9) })).later === 1 && build(job({ lastContactedAt: days(7) })).due.length === 1);
ok('a note sent, or a week skipped, waits seven days', build(job({ startUpdate: { at: days(2) } })).later === 1 && build(job({ startUpdate: { at: days(20), skippedAt: days(2) } })).later === 1);
ok('someone who just signed waits too', build(job({ contractSignedAt: days(2) })).later === 1);
ok('a Firestore time reads the same', build(job({ lastContactedAt: { toMillis: () => NOW - 86400000 } })).later === 1 && build(job({ lastContactedAt: { seconds: NOW / 1000 - 86400 } })).later === 1);
ok('no dates at all: a note is offered', build(job({ contractSignedAt: null })).due.length === 1);
ok('the longest wait comes first', build([job({ id: 'x', lastContactedAt: days(8) }), job({ id: 'y', lastContactedAt: days(15) })]).due.map((r) => r.id).join() === 'y,x');

section('What is saved');
const row = build(job({ scheduledDate: '2027-03-18' }), { orders: null }).due[0];
const saved = U.sent(job(), row.facts, 'sms', days(0), 'u1');
ok('when, how, by whom and what it said', saved.via === 'sms' && saved.by === 'u1' && saved.facts.start === '2027-03-18' && saved.facts.end === '' && saved.facts.materials === '' && saved.skippedAt === null && !JSON.stringify(saved).includes('undefined'));
ok('a skip keeps what the last note said', JSON.stringify(U.skipped({ startUpdate: saved }, 'z').facts) === JSON.stringify(saved.facts) && U.skipped({}, 'z').skippedAt === 'z');
done();
