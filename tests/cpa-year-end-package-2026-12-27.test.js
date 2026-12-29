/**
 * tests/cpa-year-end-package-2026-12-27.test.js: the CPA year-end package (flag cpaYearEndPackage, J-086).
 *
 *   A. the figures, against Money, the sub tracker, the 1099 list and the Stripe card
 *   B. who may have it: the owner, for their own company, and nobody else
 *   C. what must never be in the file
 *   D. unknown is said, never $0 and never guessed
 *   E. the spreadsheet itself, and the wiring
 *
 * Every company, customer, payee and amount is made up (lib/year-end-world.js).
 * Run: node tests/cpa-year-end-package-2026-12-27.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('CPA year-end package');
const World = require('./lib/expense-import-world.js'), Y = require('./lib/year-end-world.js');
const { readZip: unzip } = require('../functions/zip-lite.js');
const X = require('../functions/xlsx-lite.js');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const eq = (name, a, b) => ok(name + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)), JSON.stringify(a) === JSON.stringify(b));

const W = { db: World.fakeDb(), flags: { cpaYearEndPackage: true }, logs: [] };
const S = Y.loadServer(W);
const L = require('../functions/year-end-package-logic.js');
const EC = (() => { const w = {}; vm.runInNewContext(read('docs/pro/js/expense-config.js'), { window: w }); return w.ExpenseConfig; })();
const Money = (() => { const w = { addEventListener() {} }; vm.runInNewContext(read('docs/pro/js/money-dashboard.js'), { window: w, document: { addEventListener() {}, querySelector: () => null }, console, setTimeout }); return w.MoneyDashboard; })();
const Paper = require('../docs/pro/js/sub-paperwork-logic.js'), StripeUI = require('../docs/pro/js/stripe-ledger-ui-logic.js');

const base = (o) => Object.assign({ company: { name: 'Sample Roofing Co' }, year: 2026, nowMs: Y.NOW, tz: 'America/New_York', leads: Y.LEADS, invoices: Y.INVOICES, expenses: Y.EXPENSES, subs: Y.SUBS, suppliers: Y.SUPPLIERS, stripe: Y.STRIPE, spendMonths: Y.SPEND.months, imports: [] }, o);
const cells = (sheets) => sheets.flatMap((s) => s.rows.flat()).map((c) => (c && typeof c === 'object' ? c.v : c)).filter((c) => c != null);
const flat = (d) => cells(L.sheets(d)).join('\n');
const cost = (o) => Object.assign({ id: 'x', companyId: Y.OWNER, supplier: 'Sample Shop', category: 'materials', costType: 'direct', amountCents: 1000, taxCents: 0, leadId: 'pat', date: Y.at('2026-03-10'), paidFrom: 'cash', receiptUrl: 'https://example.com/r' }, o);
const sum = (rows, f) => rows.reduce((t, r) => t + f(r), 0);

(async () => {
  section('A. THE FIGURES AGREE WITH NBD PRO');
  const d = L.build(base());
  const live = Y.EXPENSES.filter((e) => !e.deleted), m = Money.computePnL({ year: 2026, leads: Y.LEADS, invoices: Y.INVOICES, expenses: live, suppliers: [], now: new Date(Y.NOW) });
  eq('collected is Money\'s Collected, refunds off, each payment in its own year', d.income.net, m.collectedCents);
  const twin = Object.assign({}, Y.INVOICES.find((i) => (i.payments || []).length), { id: 'twin', deleted: true }), withTwin = Y.INVOICES.concat([twin]);
  eq('a deleted duplicate adds nothing here or on Money', [L.build(base({ invoices: withTwin })).income.net, Money.computePnL({ year: 2026, leads: Y.LEADS, invoices: withTwin, expenses: live, suppliers: [], now: new Date(Y.NOW) }).collectedCents], [d.income.net, d.income.net]);
  eq('costs plus mileage plus estimates is Money\'s Spent', d.total + sum(d.mileage, (r) => r.total) + sum(d.estimated, (r) => r.total), m.spentCents);
  eq('months add up to the year', [sum(d.months, (x) => x.in + x.refunds), sum(d.months, (x) => x.costs)], [d.income.net, d.total]);
  eq('tax lines, categories and ways of paying each add up to the same total', [sum(d.byLine, (x) => x.total), sum(d.cats, (x) => x.total), sum(d.byPaid, (x) => x.total)], [d.total, d.total, d.total]);
  eq('job costs, costs with no customer and overhead add up to the same total', sum(d.jobs, (j) => j.costs) + sum(d.noJob, (r) => r.total) + sum(d.overhead, (r) => r.total), d.total);
  ok('a credit comes off, tax included', L.build(base({ expenses: [cost({}), cost({ id: 'y', entryType: 'credit', amountCents: 400, taxCents: 28 })] })).total === 572);
  ok('a voided cost, an estimate and mileage are in no total', L.build(base({ expenses: [cost({ deleted: true }), cost({ id: 'e', estimated: true }), cost({ id: 'm', category: 'mileage', costType: 'overhead' })] })).total === 0);
  const edge = L.build(base({ expenses: [cost({ id: 'a', date: new Date('2027-01-01T04:30:00Z') }), cost({ id: 'b', date: new Date('2027-01-01T05:30:00Z') }), cost({ id: 'c', date: '2026-01-01' })] }));
  eq('the year turns at midnight in the company\'s own time zone', edge.costs.map((r) => r.id), ['c', 'a']);
  eq('an old cost kept in dollars still counts', L.build(base({ expenses: [cost({ amountCents: undefined, amount: '12.34' })] })).total, 1234);
  // Stripe: the same rules as the card on Money, month by month.
  const st = [3, 5, 8, 9, 10, 12].map((mo) => StripeUI.monthTotals(Y.STRIPE, Date.UTC(2026, mo - 1, 15, 17)));
  eq('Stripe gross, fees and refunds are the Stripe card\'s', [d.stripe.t.gross, d.stripe.t.fees, d.stripe.t.refunds], [sum(st, (x) => x.grossCents), sum(st, (x) => x.feeCents), sum(st, (x) => x.refundCents)]);
  ok('NBD Pro subscription money and failed charges are not Stripe income', d.stripe.t.count === 5);

  section('A. JOB PROFIT');
  const job = (n) => d.jobs.find((j) => j.name === n);
  eq('a finished job with its costs in shows profit on the whole job', [job('Pat Example').profit.status, job('Pat Example').profit.grossProfitCents], ['ok', 1420000 - job('Pat Example').costs]);
  ok('a finished job with no crew cost shows no profit and says why', job('Lee Testcase').profit.grossProfitCents === null && /crew \/ sub labor not logged/.test(job('Lee Testcase').note));
  ok('a job still being built shows no profit', job('Kit Madeup').profit.grossProfitCents === null && job('Kit Madeup').state === 'Being built');
  eq('a job that crosses the new year keeps this year\'s money apart from the whole job', [job('Olive Lastyear').in, job('Olive Lastyear').profit.collectedCents], [400000, 800000]);

  section('A. SUBS AND 1099s');
  const sub = (n, x) => (x || d).subs.find((s) => s.name === n);
  const paper = Paper.yearTotals(live, Y.SUBS, 2026);
  eq('a roster sub\'s total is the sub tracker\'s', sub('Example Crew LLC').service, paper.subs[0].totals.cents);
  eq('two spellings of one payee are one row', [sub('Example Crew LLC').count, d.subs.filter((s) => /Example Crew/.test(s.name)).length], [3, 1]);
  eq('card payments are kept apart from cash, checks and Zelle', [sub('Example Crew LLC').direct, sub('Example Crew LLC').card], [475000, 130000]);
  ok('W-9: on file, asked for and missing are three answers', sub('Example Crew LLC').w9 === 'On file' && sub('Placeholder Gutters').w9 === 'Asked for, not in' && sub('Made Up Drywall').w9 === 'Missing');
  const w9 = (o, sup) => L.build(base({ expenses: [cost({ category: 'subcontractor', supplier: 'Solo Payee LLC', amountCents: 250000, paidFrom: 'check', ...o })], suppliers: sup ? [Object.assign({ displayName: 'solo payee' }, sup)] : [] })).subs[0];
  ok('a W-9 marked on the supplier record counts too', w9({}, { w9Status: 'received' }).w9 === 'On file' && w9({}, { w9Status: 'verified' }).w9 === 'On file' && w9({}, { w9Status: 'requested' }).w9 === 'Asked for, not in');
  ok('exactly the limit is over it, one cent under is not', w9({ amountCents: 200000 }).over && !w9({ amountCents: 199999 }).over);
  ok('over the limit by card alone is not a 1099 from the company', !w9({ paidFrom: 'business_credit_card' }).over && /card company reports/.test(w9({ paidFrom: 'business_credit_card' }).say));
  ok('over the limit only with payments nobody explained reads "could be"', /^Could be over/.test(w9({ paidFrom: '' }).say));
  ok('a corporation is noted, never dropped', w9({}, { taxClassification: 's_corp' }).over && /corporation/.test(w9({}, { taxClassification: 's_corp' }).notes.join()));
  ok('sales tax is not in the 1099 figure', w9({ amountCents: 100000, taxCents: 7000 }).service === 100000);
  const lim = [2023, 2024, 2025, 2026, 2027].map((y) => Money.computePnL({ year: y, leads: [], invoices: [], expenses: [], suppliers: [] }).thresholdCents);
  eq('the limits are Money\'s, year by year', [2023, 2024, 2025, 2026, 2027].map(L.limitCents), lim);
  const names = ['Example Crew, LLC', 'EXAMPLE CREW (Pat)', 'C.A. Roofing Co', 'A & B Siding Inc.', 'Company', 'Ltd', '', '  ', 'Señor Tile', '[old] Crew'];
  eq('payee matching is the sub tracker\'s, on the same names', names.map(L.payeeKey), names.map(Paper.payeeKey));

  section('A. THE CATEGORY MAP');
  const keys = EC.CATEGORIES.map((c) => c.key).filter((k) => k !== 'mileage');
  eq('every category has a tax line, and none is made up', L.CATS.map((c) => c.key).sort(), keys.slice().sort());
  ok('labels are the ones on the Expenses screen', L.CATS.every((c) => c.label === EC.labelFor(c.key)));
  const hint = (k) => (/L(\d+)/.exec(EC.CATEGORIES.find((c) => c.key === k).scheduleCHint) || [])[1];
  ok('and the line agrees with the hint already in the app', L.CATS.every((c) => parseInt(c.no, 10) === Number(hint(c.key))));
  ok('ways of paying use the same words as the app', EC.PAID_FROM.every((p) => L.PAID_FROM[p.key]));

  section('B. THE OWNER, AND ONLY THE OWNER');
  Y.seed(W.db); Y.seed(W.db, 'other-co', { ownerId: 'other-owner', name: 'Other Sample Co' });
  // Another company's row that this login once made, and one of its customers.
  W.db.store.set('expenses/leak', cost({ companyId: 'other-co', userId: Y.OWNER, supplier: 'LEAKED PAYEE', amountCents: 777700 }));
  W.db.store.set('leads/leak', { companyId: 'other-co', userId: Y.OWNER, firstName: 'LEAKED', lastName: 'Customer', stage: 'closed' });
  W.db.store.set('invoices/leak', { companyId: 'other-co', createdBy: Y.OWNER, leadId: 'leak', total: 9999, balanceDue: 0, payments: [{ amount: 9999, at: Y.at('2026-02-02') }] });
  const call = async (uid, token, data) => { try { return await S.yearEndPackage({ auth: uid && { uid, token: token || {} }, data: data === undefined ? { year: 2026 } : data }); } catch (e) { return { code: e.code, message: e.message }; } };
  const mine = await call(Y.OWNER), team = await call('other-owner', { companyId: 'other-co', role: 'company_admin' });
  ok('the owner gets the file', /^sample-roofing-co-year-end-2026-made-\d{4}-\d{2}-\d{2}\.xlsx$/.test(mine.filename) && mine.base64.length > 1000);
  ok('an owner whose login is not the company id gets theirs', /^sample-roofing-co-/.test(team.filename));
  eq('and it is the same made-up year: the totals match the figures above', [mine.summary.collectedCents, mine.summary.costCents], [d.income.net, d.total]);
  const everything = Object.values(unzip(Buffer.from(mine.base64, 'base64'))).join('\n');
  ok('nothing of another company is in it, even a row this login made there', !/LEAKED/.test(everything) && !/7777/.test(everything));
  for (const [who, uid, token] of [['a company admin who is not the owner', 'admin-2', { companyId: Y.OWNER, role: 'company_admin' }], ['a manager', 'm', { companyId: Y.OWNER, role: 'manager' }], ['a rep', 'r', { companyId: Y.OWNER, role: 'sales_rep' }],
    ['a viewer', 'v', { companyId: Y.OWNER, role: 'viewer' }], ['a platform admin', 'p', { companyId: Y.OWNER, role: 'admin' }], ['the owner of another company', 'other-owner', { companyId: Y.OWNER }], ['an invited rep with no company', 'z', { role: 'sales_rep' }]]) {
    eq(who + ' is refused', (await call(uid, token)).code, 'permission-denied');
  }
  eq('nobody signed in is refused', (await call(null)).code, 'unauthenticated');
  ok('a company named in the request changes nothing', !/Other Sample/.test(Object.values(unzip(Buffer.from((await call(Y.OWNER, {}, { year: 2026, companyId: 'other-co' })).base64, 'base64'))).join('')));
  W.disabled = [Y.OWNER]; eq('a suspended login is refused', (await call(Y.OWNER)).code, 'permission-denied'); W.disabled = [];
  W.flags.cpaYearEndPackage = false; eq('with the switch off there is no file, for the owner too', (await call(Y.OWNER)).code, 'failed-precondition'); W.flags.cpaYearEndPackage = true;
  ok('a year that is not a year is refused', (await Promise.all([{}, { year: '2026' }, { year: 1999 }, { year: 2026.5 }, { year: new Date().getUTCFullYear() + 1 }, null].map((x) => call(Y.OWNER, {}, x)))).every((r) => r.code === 'invalid-argument'));
  const before = W.db.store.size, stamp = JSON.stringify([...W.db.store]);
  await call(Y.OWNER);
  ok('making the file writes nothing', W.db.store.size === before && JSON.stringify([...W.db.store]) === stamp);
  ok('App Check is on, it is rate limited, and it sends nothing', S.yearEndPackage.opts.enforceAppCheck === true && W.limits.includes('yearEndPackage') && !/resend|sendgrid|twilio|nodemailer|\.send\(|storage\(\)/i.test(read('functions/year-end-package.js').replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('the log has counts, no name and no amount', W.logs.some((l) => /^year_end_package /.test(l)) && !W.logs.some((l) => /Sample|Example|Pat|cents/i.test(l)));

  section('C. WHAT IS NEVER IN THE FILE');
  const ssn = ['123', '45', '6789'].join('-'), ein = ['12', '3456789'].join('-'), card = ['4111', '1111', '1111', '1111'].join(' '), phone = ['555', '010', '0123'].join('-');
  const nasty = flat(L.build(base({
    expenses: [cost({ category: 'subcontractor', supplier: 'Sam ' + ssn, note: 'NOTE TEXT ' + ssn }), cost({ id: 'b', supplier: 'Shop ' + card }), cost({ id: 'c', supplier: 'Bob ' + phone + ' bob@example.com' }), cost({ id: 'd', supplier: 'Acct 123456789012' })],
    subs: [{ id: 's9', name: 'Tile ' + ein, legalName: 'Tile ' + ein, w9Status: 'on_file', paperworkNote: 'PAPER NOTE' }], leads: Y.LEADS.concat([{ id: 'pat', firstName: 'Pat', lastName: ssn, stage: 'closed' }]),
    imports: [{ fileName: 'costs ' + ssn + '.csv', day: '2026-01-02', netCents: 1, count: 1 }] })));
  ok('a tax ID, card, account or phone number somebody typed into a name is taken out', ![ssn, ein, card, phone, '123456789012', 'bob@example.com'].some((x) => nasty.includes(x)) && nasty.includes('[number left out]'));
  ok('notes stay out', !/NOTE TEXT|PAPER NOTE/.test(nasty));
  ok('no customer phone, email or street is in the file', !/555-010-0100|@example\.com|1 Example Street/.test(everything));
  ok('a date in a file name and an ordinary invoice number are left alone', L.scrub('costs-2026-12-27.csv') === 'costs-2026-12-27.csv' && L.scrub('Order 48213') === 'Order 48213');

  section('D. UNKNOWN IS SAID');
  const gap = (k, x) => L.gaps(x || d).find((g) => g.key === k);
  eq('costs with no job, no payee and no category are counted', ['no_job', 'payee', 'category', 'w9', 'short'].map((k) => (gap(k) || {}).n), [2, 1, 1, 3, 1]);
  ok('a payment with no date is listed and is in no year', gap('undated').cents === 90000 && !d.jobs.some((j) => j.name === 'Ray Invented'));
  const odd = (o) => L.build(base({ invoices: [Object.assign({ id: 'v', leadId: 'pat', total: 800, balanceDue: 0 }, o)] })), said = (x) => (gap('undated', x) || { cents: 0 }).cents;
  eq('a voided, cancelled or written-off invoice nobody paid is not a payment', ['void', 'Voided', 'cancelled', 'canceled', 'uncollectible'].map((status) => said(odd({ status }))), [0, 0, 0, 0, 0]);
  eq('nor is an unpaid invoice that never recorded a balance', said(odd({ status: 'sent', balanceDue: undefined })), 0);
  ok('it was never in the income, so the total does not move', odd({ status: 'void' }).income.net === 0 && !/Put a date on it/.test(flat(odd({ status: 'void' }))));
  eq('a real payment typed in with no date is still listed, on a voided invoice too', [said(odd({ status: 'void', payments: [{ amount: 300 }] })), said(odd({ status: 'paid', balanceDue: undefined })), said(odd({ status: 'partial', balanceDue: 500 }))], [30000, 80000, 30000]);
  ok('a month with no costs is named; a month that has not come is not', /July/.test(gap('quiet').why) && !/November|December/.test(L.gaps(L.build(base({ nowMs: Date.UTC(2026, 9, 20), expenses: [] }))).find((g) => g.key === 'quiet').why));
  const none = L.build(base({ stripe: null, spendMonths: null, imports: null })), text = flat(none);
  ok('Stripe that could not be read says so and shows no fee, not $0', /Stripe could not be read/.test(text) && L.summary(none).stripeFeeCents === null && L.summary(none).unread.length === 3);
  ok('a Stripe charge with no fee known is flagged', gap('fee').n === 1);
  const dup = { id: 'l1', leadId: 'pat', total: 14200, balanceDue: 0, source: 'external', externalNumber: 'ex-101', payments: [{ amount: 14200, at: Y.at('2026-03-20') }] };
  ok('an invoice counted twice is flagged, not quietly dropped', gap('twice', L.build(base({ invoices: Y.INVOICES.concat([dup]) }))).cents === 1420000);
  ok('a cost on a deleted customer still counts and is flagged', (() => { const x = L.build(base({ expenses: [cost({ leadId: 'gone' })] })); return x.total === 1000 && gap('gone', x).n === 1; })());
  ok('it always says the bank was not checked', /can't see the bank/.test(flat(L.build(base({ expenses: [], invoices: [], stripe: [] })))));
  ok('a year with nothing in it still makes a file', X.buildXlsx(L.sheets(L.build(base({ leads: [], expenses: [], invoices: [], subs: [], suppliers: [], stripe: [], imports: [] }))), new Date(0)).length > 1000);
  const good = W.db;
  const fail = (name) => Object.assign({}, good, { collection: (n) => (n === name ? { where: () => { throw Object.assign(new Error('down'), { code: 14 }); }, get: async () => { throw new Error('down'); } } : good.collection(n)) });
  for (const n of ['expenses', 'invoices', 'leads', 'suppliers', 'companies/' + Y.OWNER + '/subs']) { W.db = fail(n); eq('if ' + n.split('/').pop() + ' can\'t be read there is no file at all', (await call(Y.OWNER)).code, 'unavailable'); }
  W.db = good;

  section('E. THE SPREADSHEET AND THE WIRING');
  const zip = unzip(Buffer.from(mine.base64, 'base64')), xml = (n) => String(zip['xl/worksheets/sheet' + n + '.xml']);
  eq('eight sheets', (String(zip['xl/workbook.xml']).match(/<sheet name="([^"]+)"/g) || []).map((x) => x.slice(13, -1)), ['Start here', 'Costs by tax line', 'Job profit', 'Subs and 1099s', 'Stripe', 'Still missing', 'For the CPA', 'Every cost']);
  ok('money is written as numbers with cents, dates as dates', /<v>7100\.00<\/v>/.test(xml(5)) && new RegExp('<v>' + X.dayNumber('2026-03-05') + '</v>').test(xml(8)));
  const trick = String(unzip(X.buildXlsx([{ name: 'A/B:C', rows: [['=1+1', '+2', '<b>&"\u0001', { v: -5, f: 'money' }, { v: '2026-02-31', f: 'date' }]] }], new Date(0)))['xl/worksheets/sheet1.xml']);
  ok('a name that looks like a formula stays text, and odd characters can\'t break the file', !/<f>/.test(trick) && /=1\+1/.test(trick) && /&lt;b&gt;&amp;&quot;</.test(trick) && /<v>-0\.05<\/v>/.test(trick) && /2026-02-31/.test(trick));
  ok('it says draft, not tax advice, and leaves the choices to the CPA', /not tax advice/.test(everything) && L.questions(d).length >= 10);
  // The switch, the card and the lazy load are driven for real in cpa-year-end-package-ui-2026-12-27.test.js.
  ok('the function is exported', /exports\.yearEndPackage = require\('\.\/year-end-package'\)\.yearEndPackage;/.test(read('functions/index.js')));
  done();
})().catch((e) => { console.error(e); process.exit(1); });
