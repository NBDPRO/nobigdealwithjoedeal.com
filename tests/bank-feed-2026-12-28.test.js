/**
 * tests/bank-feed-2026-12-28.test.js: the read-only bank feed (flag bankFeed, J-089).
 *
 *   A. the provider file (bank-provider-stripe.js): what it asks Stripe for, what is read, what is thrown away
 *   B. what a bank line means (bank-feed-logic.js), and the one new duplicate rule (expense-import-logic.js 3b)
 *   C. the server (bank-feed.js) with the real cost import behind it: never twice, the owner only, no secret comes out
 *   D. wiring: no rule and no other server file opens it, the sign-in page's headers
 *
 * Every bank, account, payee, amount and key below is made up. No network.
 * Run: node tests/bank-feed-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const World = require('./lib/expense-import-world.js');
const { fakeStripe, err, at, CLIENT_SECRET, PK } = require('./lib/fake-stripe.js');
const ROOT = path.join(__dirname, '..');
const { parseTags } = require('./lib/src-kit');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, extra) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); } }
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), { got: a, want: b }); }
const fails = (p) => p.then(() => null, (e) => e);

const P = require('../functions/bank-provider-stripe.js');
const Feed = require('../functions/bank-feed-logic.js');
const L = require('../functions/expense-import-logic.js');
const tx = (id, day, cents, description, more) => Object.assign({ id, day, cents, description }, more);

const OWNER = '1phDvAVXHSg82wDLegAbQFq14Ci1', NOW = Date.parse('2027-02-10T15:00:00Z');

(async () => {
  console.log('A. THE PROVIDER');
  {
    const F = fakeStripe({ page: 2, accounts: [{ id: 'fca_1', display_name: 'Business Checking 000123456789', last4: '1111', transactions: [
      tx('t1', '2027-01-05', -4900, 'SAMPLE SOFTWARE CO 4111 1111 1111 1111'), tx('t2', '2027-01-06', 120000, 'DEPOSIT'), tx('t3', '2027-01-07', -500, 'NOT YET', { status: 'pending' }),
      tx('t4', '2027-01-08', -1.5, 'BAD AMOUNT'), tx('t5', '2027-01-09', 0, 'ZERO'), tx('t6', '2027-01-10', -700, 'ELSEWHERE', { currency: 'cad' }), tx('t7', '2027-01-11', -800, 'TAKEN BACK', { status: 'void' }), tx('t0', '2026-12-01', -1, 'TOO OLD')] },
      { id: 'fca_2', display_name: 'Savings', last4: '2222', transactions: [] }, { id: 'fca_3', display_name: 'Savings', last4: '3333', category: 'credit', transactions: [] }] });
    const h = await P.holder('', 'co-1', F);
    eq('the holder is one Stripe customer, asked for once and marked as not a customer', [h, await P.holder(h, 'co-1', F), F.count('customers.create'), F.idem, /not a customer/.test(F.calls[0].params.name), 'email' in F.calls[0].params], ['cus_MADEUP1', 'cus_MADEUP1', 1, 'bank-feed-holder-co-1', true, false]);
    const st = await P.start(h, F);
    eq('the sign-in asks for transactions and nothing else', F.calls[1].params, { account_holder: { type: 'customer', customer: h }, permissions: ['transactions'] });
    ok('it says whether it is the live one', st.live === true && st.clientSecret === CLIENT_SECRET);
    F.signIn();
    const a = await P.accounts(h, F);
    eq('accounts: name, bank and kind; the last four digits only where two names are the same', a.map((x) => [x.name, x.bank, x.kind, x.asleep]), [['Business Checking •••', 'Sample Bank', 'business_debit_card', false], ['Savings', 'Sample Bank', 'business_debit_card', false], ['Savings', 'Sample Bank', 'business_credit_card', false]].map((x, i) => (i ? [x[0] + ' ending ' + '23'[i - 1].repeat(4)] : [x[0]]).concat(x.slice(1))));
    ok('a list longer than one page is read to the end', F.count('accounts.list') === 2);
    ok('looking at the list starts no reading', !F.count('accounts.subscribe') && !F.count('transactions.list'));
    F.slow = true;
    let r = await P.transactions('fca_1', { since: at('2027-01-01'), after: '' }, F);
    eq('the first read of an account starts the daily one, and says it is still coming', [r.state, r.list.length, F.count('accounts.subscribe'), F.count('transactions.list')], ['reading', 0, 1, 0]);
    F.state = 'succeeded';
    r = await P.transactions('fca_1', { since: at('2027-01-01'), after: '' }, F);
    eq('posted lines in signed cents, card digits taken out; a line taken back is marked; pending and zero are left', r.list.map((t) => [t.id, t.cents, t.text, t.void]), [['t1', -4900, 'SAMPLE SOFTWARE CO •••', false], ['t2', 120000, 'DEPOSIT', false], ['t7', -800, 'TAKEN BACK', true]]);
    eq('a line it cannot read and one in another currency are counted, not dropped in silence', [r.unread, r.foreign, r.cursor, F.count('accounts.subscribe')], [1, 1, 'fctxnref_0001', 1]);
    r = await P.transactions('fca_1', { since: at('2027-01-01'), after: r.cursor }, F);
    ok('the next read asks only for what changed since', r.list.length === 0 && F.calls[F.calls.length - 1].params.transaction_refresh.after === 'fctxnref_0001');
    F.state = 'failed'; eq('a failed read keeps its place', [(r = await P.transactions('fca_1', { since: 1, after: 'c1' }, F)).state, r.cursor], ['failed', 'c1']);
    F.linked[0].status = 'inactive'; ok('an account the bank has closed off is asleep, and is not asked', (await P.transactions('fca_1', { since: 1, after: '' }, F)).state === 'asleep');
    for (const [what, e, words] of [['a key without this permission', err('StripePermissionError'), /may not include Financial Connections/], ['a registration not approved', err('StripeInvalidRequestError'), /registration is approved/], ['Stripe down', err('StripeAPIError'), /did not answer/]]) {
      F.refuse = e; const got = await fails(P.start(h, F)); ok(what + ": said in our words, without Stripe's ids", got instanceof P.ProviderError && words.test(got.message) && !/MADEUP/.test(got.message), got.message);
    }
    r = await P.revoke(h, ['fca_1', 'fca_gone'], F);
    ok('letting go covers every linked account, picked or not, and one already gone counts as gone', r.revoked && F.count('accounts.disconnect') === 4 && F.linked.every((x) => x.status === 'disconnected') && r.steps.length === 2, r);
    F.linked[1].status = 'active'; F.stuck = true; r = await P.revoke(h, [], F);
    ok('when Stripe does not confirm, it says so and where to finish', !r.revoked && /did not confirm/.test(r.steps[0]) && r.steps.length === 3);
    const used = [...new Set(F.calls.map((c) => c.name))].sort();
    eq('everything it ever asked Stripe for: no payment, no setup, no balance, no owner', used, ['accounts.disconnect', 'accounts.list', 'accounts.retrieve', 'accounts.subscribe', 'customers.create', 'sessions.create', 'transactions.list']);
  }

  console.log('B. WHAT A LINE MEANS');
  eq('payees', ['POS DEBIT SAMPLE HARDWARE 0042 CINCINNATI OH', 'SQ *SAMPLE COFFEE', 'Zelle payment to Sample Crew JPM99abc12', 'ORIG CO NAME:SAMPLE UTILITY ORIG ID:•••', 'CHECK 1024', 'NON-CHASE ATM WITHDRAW •••', '7-SAMPLE 35123', 'RECURRING CARD PURCHASE 01/04 SAMPLE PHONE CO'].map((t) => { const p = Feed.payeeOf(t); return [p.vendor, p.paidFrom]; }),
    [['SAMPLE HARDWARE', ''], ['SAMPLE COFFEE', ''], ['Sample Crew', 'other'], ['SAMPLE UTILITY', 'other'], ['Check 1024 (payee unknown)', 'check'], ['Cash withdrawal (payee unknown)', 'atm'], ['7-SAMPLE', ''], ['SAMPLE PHONE CO', '']]);
  const old = (supplier, category, costType, ms, o) => Object.assign({ supplier, category, costType, ms }, o);
  eq('a category is guessed only when the last three costs agree', Feed.guesses([old('Sample Fuel', 'vehicle_fuel', 'overhead', 1), old('The Sample Fuel', 'vehicle_fuel', 'overhead', 2), old('Mixed Co', 'materials', 'direct', 1), old('Mixed Co', 'software', 'overhead', 2), old('Odd Co', 'materials', 'overhead', 1), old('Gone Co', 'software', 'overhead', 1, { deleted: true })]), { 'sample fuel': 'vehicle_fuel' });
  {
    const line = (ref, date, cents, text, o) => Object.assign({ accountId: 'A1', ref: 'bank:' + ref, date, cents, text, status: 'new', refund: false }, o);
    const r = Feed.review([line('b', '2027-01-05', -4900, 'SAMPLE SOFTWARE CO'), line('a', '2027-01-04', -30000, 'Payment to Sample card ending in 0000'), line('c', '2027-01-06', 250000, 'Zelle payment from Pat Example'), line('d', '2027-01-07', 4900, 'SAMPLE SOFTWARE CO'),
      line('e', '2027-01-08', 5000, 'Online Transfer from SAV'), line('f', '2027-01-09', 700, 'SAMPLE STORE', { refund: true }), line('g', '2027-01-10', -900, 'SAMPLE LUNCH', { status: 'skipped' }), line('h', '2027-01-11', -100, 'OTHER ACCOUNT', { accountId: 'A9' }), line('i', '2027-01-12', -1500, 'SAVED ONE'), line('j', '2027-01-13', -1600, 'TAKEN BACK', { void: true }), line('k', '2027-01-14', -1700, 'SAVED THEN TAKEN BACK', { void: true })],
    { expenses: [{ supplier: 'x', externalRef: 'bank:i' }, { supplier: 'y', externalRef: 'bank:k' }], paidFrom: { A1: 'business_debit_card' } });
    eq('oldest first; saved, skipped and other accounts are out', r.rows.map((x) => [x.ref, x.entryType, x.cents]), [['bank:a', 'cost', 30000], ['bank:b', 'cost', 4900], ['bank:d', 'credit', 4900], ['bank:f', 'credit', 700]]);
    ok('a card payment is flagged; so is money back from a known payee; one the owner called a refund is not', /card payment/.test(r.rows[0].flagged) && !r.rows[1].flagged && /refund\?/.test(r.rows[2].flagged) && !r.rows[3].flagged);
    eq('a customer payment and a transfer in are never costs', r.moneyIn.map((x) => x.ref), ['bank:e', 'bank:c']);
    eq('a line the bank took back stops waiting; one already saved is told', r.takenBack.map((x) => [x.ref, x.cents]), [['bank:k', -1700]]);
    eq('skipped lines can be put back', r.skipped.map((x) => x.ref), ['bank:g']);
  }
  {
    const saved = (o) => L.ledgerRow('s1', Object.assign({ supplier: 'Sample Roofing Supply', amountCents: 32218, taxCents: 0, category: 'materials', costType: 'direct', date: '2027-01-03', paidFrom: 'business_debit_card' }, o), (v) => v);
    const row = (o) => Object.assign({ line: 1, job: 'Overhead', vendor: 'SMPL RFG SPLY', date: '2027-01-05', cents: 32218, taxCents: 0, category: 'software', categoryText: '', costType: '', paidFrom: 'business_debit_card', entryType: 'cost', receiptUrl: '', note: '', creditRef: '', reason: '', relatedExpenseId: '', relatedRef: '', ref: 'bank:' + 'a'.repeat(32), flagged: '', errors: [] }, o);
    const st = (r, l, confirm) => L.classify([r], { leads: [], ledger: [l], creditsOn: true, confirm: confirm || {} })[0].status;
    eq('the same amount under two names is asked about: bank after hand, bank after file, file after bank', [st(row(), saved()), st(row(), saved({ source: 'import', importBatchId: 'b', externalRef: 'FILE-1' })), st(row({ ref: 'FILE-2' }), saved({ source: 'import', importBatchId: 'b', externalRef: 'bank:x' }))], ['possible', 'possible', 'possible']);
    eq('a yes settles it; six days apart, another amount, or two file rows are left alone', [st(row(), saved(), { 1: ['near'] }), st(row({ date: '2027-01-09' }), saved()), st(row({ cents: 32219 }), saved()), st(row({ ref: 'FILE-2' }), saved({ source: 'import', importBatchId: 'b', externalRef: 'FILE-1' }))], ['ready', 'ready', 'ready', 'ready']);
    ok('naming a job does not wave a flagged bank line through', st(row({ flagged: 'This looks like a transfer' }), saved({ amountCents: 1 })) === 'possible');
  }

  console.log('C. THE SERVER');
  const W = { db: World.fakeDb(), logs: [], flags: { bankFeed: true, bulkExpenseImport: true, costCredits: true } };
  const B = World.loadServer(W, 'bank-feed.js'), X = World.loadServer(W);
  const T = B._test, db = W.db;
  await db.doc('leads/lead-1').set({ companyId: OWNER, userId: OWNER, customerId: 'NBD-0101', firstName: 'Pat', lastName: 'Example', activeJobId: 'job-1' });
  await db.doc('expenses/hand-1').set({ companyId: OWNER, userId: OWNER, supplier: 'Sample Software Co', amountCents: 4900, taxCents: 0, category: 'software', costType: 'overhead', paidFrom: 'business_debit_card', date: { toMillis: () => Date.parse('2026-12-05T17:00:00Z') }, source: 'manual' });
  await db.doc('expenses/other').set({ companyId: 'other-co', userId: 'other-co', supplier: 'Sample Hardware', amountCents: 5791, category: 'software', costType: 'overhead', externalRef: 'x', date: { toMillis: () => 5 } });
  const F = fakeStripe({ accounts: [{ id: 'fca_A1', display_name: 'Business Checking', transactions: [
    tx('t1', '2027-01-05', -4900, 'SAMPLE SOFTWARE CO'), tx('t2', '2027-01-06', -5791, 'SAMPLE HARDWARE 0042'), tx('t3', '2027-01-07', 250000, 'Zelle payment from Pat Example'), tx('t4', '2027-01-08', -1200, 'SAMPLE LUNCH'), tx('t0', '2026-12-20', -100, 'BEFORE THE START')] },
    { id: 'fca_A2', display_name: 'Personal', transactions: [tx('p1', '2027-01-06', -7700, 'PRIVATE THING')] }] });
  let now = NOW; const seen = [], opened = [];
  const run = async (data, o) => { const r = await T.run(Object.assign({ db, uid: OWNER, companyId: OWNER, data, io: F, nowMs: now }, o)); (data.action === 'connect' ? opened : seen).push(r); return r; };
  const feed = () => db.store.get('bankFeeds/' + OWNER), pick = (ids, since) => ({ action: 'accounts', picks: ids.map((id) => ({ id, paidFrom: 'business_debit_card' })), since });

  ok('no Stripe key on the server (or the stub): not set up, and Stripe is not called', T.stripeClient('__unset__') === null && T.stripeClient('') === null && (await run({ action: 'status' }, { io: { stripe: null } })).ready === false && /not set up/.test((await fails(run({ action: 'connect', publishableKey: PK }, { io: { stripe: null } }))).message) && !F.calls.length);
  for (const [what, k] of [['no key', ''], ['a secret key', 'sk_' + 'live_MADEUPmadeup0001'], ['something else', 'hello']]) ok(what + ' in the publishable key box is refused and not kept', (await fails(run({ action: 'connect', publishableKey: k }))).code === 'invalid-argument' && !feed());
  ok('the test key against a live server is refused in plain words', /starts with pk_live_/.test((await fails(run({ action: 'connect', publishableKey: PK.replace('live', 'test') }))).message) && !feed().publishableKey);
  let r = await run({ action: 'connect', publishableKey: PK });
  eq('connect opens one sign-in and hands back only what the page needs', r, { clientSecret: CLIENT_SECRET, publishableKey: PK });
  ok('the publishable key is asked for once', (await run({ action: 'status' })).hasKey === true && (await run({ action: 'connect' })).publishableKey === PK && F.count('customers.create') === 1);
  ok('the sign-in\'s secret is stored nowhere', !JSON.stringify([...db.store.values()]).includes(CLIENT_SECRET));
  ok('back from the bank with nothing shared: said, and still not connected', /shared no account/.test((await fails(run({ action: 'linked' }))).message) && (await run({ action: 'status' })).connected === false);
  F.signIn(); r = await run({ action: 'linked' });
  eq('connected: the account list comes back and nothing is picked', [r.connected, r.accounts.map((a) => a.name), r.picked], [true, ['Business Checking', 'Personal'], {}]);
  r = await run({ action: 'review' });
  ok('with no account picked, nothing is read', !F.count('accounts.subscribe') && !F.count('transactions.list') && r.waiting === 0);
  for (const [what, d] of [['an unknown account', pick(['ZZ'], '2027-01-01')], ['no account', pick([], '2027-01-01')], ['a start in the future', pick(['fca_A1'], '2027-03-01')], ['a start further back than the bank goes', pick(['fca_A1'], '2026-08-01')]]) ok(what + ' is refused', (await fails(run(d))).code === 'invalid-argument');
  await run(pick(['fca_A1'], '2027-01-01')); F.slow = true;
  r = await run({ action: 'review' });
  ok('the first look says the bank is still sending', r.waiting === 0 && /still sending charges from Business Checking/.test(r.notices.join()));
  F.state = 'succeeded'; F.slow = false; now += 5000;
  r = await run({ action: 'review' });
  ok('only the picked account is ever read', F.calls.filter((c) => /subscribe|transactions|retrieve/.test(c.name)).every((c) => !JSON.stringify(c.params).includes('fca_A2')) && F.count('transactions.list') === 1);
  eq('three charges wait; the software one has its category from last time', r.rows.map((x) => [x.vendor, x.category, x.cents]), [['SAMPLE SOFTWARE CO', 'software', 4900], ['SAMPLE HARDWARE', '', 5791], ['SAMPLE LUNCH', '', 1200]]);
  ok('the customer payment is left out of costs, and the charge before the start is not here', r.moneyInCount === 1 && !JSON.stringify(r).includes('BEFORE THE START'));
  ok('nothing was written to expenses', [...db.store.keys()].filter((k) => k.startsWith('expenses/')).length === 2);
  await run({ action: 'review' }); await run({ action: 'review', fresh: true });
  ok('opening it again right away does not ask Stripe', F.count('transactions.list') === 1);

  const save = (rows, take, confirm) => { const t = rows.filter((x) => take.includes(x.line)); return X._test.commit({ db, uid: OWNER, companyId: OWNER, creditsOn: true, data: { batchId: 'batch-' + 'x'.repeat(12) + save.n++, fileName: 'Bank feed', rows, confirm: confirm || {}, take, expect: { count: t.length, netCents: t.reduce((s, x) => s + x.cents, 0) } } }); };
  save.n = 0;
  const rows = r.rows.map((x) => (x.vendor === 'SAMPLE HARDWARE' ? Object.assign({}, x, { category: 'materials', job: 'NBD-0101' }) : x));
  const out = await save(rows, [1, 2]);
  ok('the cost import saves two of them, one on the job', out.saved && out.count === 2 && [...db.store.values()].some((e) => e.supplier === 'SAMPLE HARDWARE' && e.leadId === 'lead-1' && e.costType === 'direct'), out);
  r = await run({ action: 'review' });
  eq('saved charges stop waiting', r.rows.map((x) => x.vendor), ['SAMPLE LUNCH']);
  ok('sent again, the server saves none', (await save(rows, [1, 2])).saved === false);
  now += 86400000; F.refresh = 2;
  F.accounts[0].transactions.push(tx('t5', '2027-02-08', -2000, 'SAMPLE FUEL', { refresh: 2 }));
  Object.assign(F.accounts[0].transactions[3], { description: 'SAMPLE LUNCH PLACE', refresh: 2 });
  r = await run({ action: 'review' });
  eq('the next day asks only for what is new or changed', F.calls[F.calls.length - 1].params.transaction_refresh, { after: 'fctxnref_0001' });
  eq('one new charge, one corrected, and nothing doubled', r.rows.map((x) => x.vendor), ['SAMPLE LUNCH PLACE', 'SAMPLE FUEL']);
  now += 86400000; F.refresh = 3; Object.assign(F.accounts[0].transactions[0], { status: 'void', refresh: 3 }); Object.assign(F.accounts[0].transactions[5], { status: 'void', refresh: 3 });
  r = await run({ action: 'review' });
  ok('a charge the bank takes back stops waiting; one already saved is told about, not touched', r.rows.length === 1 && /took back a charge you saved: SAMPLE SOFTWARE CO, \$49\.00/.test(r.notices.join()) && [...db.store.values()].some((e) => e.supplier === 'SAMPLE SOFTWARE CO' && e.deleted !== true), r.notices);
  now += 86400000; F.refresh = 4; [0, 5].forEach((i) => Object.assign(F.accounts[0].transactions[i], { status: 'posted', refresh: 4 }));
  r = await run({ action: 'review' });
  await X._test.undo({ db, uid: OWNER, companyId: OWNER, data: { batchId: 'batch-' + 'x'.repeat(12) + '0' } });
  eq('undoing the save puts the charges back in line', (await run({ action: 'review' })).rows.length, 4);
  const lunch = r.rows[0].ref;
  await run({ action: 'mark', ref: lunch, as: 'skipped' });
  r = await run({ action: 'review' });
  ok('"Not a cost" stays that way', r.rows.length === 3 && r.skipped.length === 1);
  await run({ action: 'mark', ref: r.moneyIn[0].ref, as: 'refund' });
  ok('"It\'s a refund" turns money in into a credit', (await run({ action: 'review' })).rows.some((x) => x.entryType === 'credit' && x.cents === 250000));
  ok('a line of another company, or a made-up one, is refused', (await fails(run({ action: 'mark', ref: 'bank:' + '0'.repeat(32), as: 'skipped' }))).code === 'not-found' && (await fails(run({ action: 'mark', ref: '../x', as: 'skipped' }))).code === 'invalid-argument');

  now += 86400000; F.linked[0].status = 'inactive';
  r = await run({ action: 'review' });
  ok('when the bank wants a new sign-in, it says so and what is here still shows', /needs you to sign in at the bank again/.test(r.notices.join()) && r.accounts[0].asleep === true && r.rows.length === 4 && r.syncedTo === '2027-02-13', r.syncedTo);
  await run({ action: 'connect' }); F.signIn(['fca_A1']); r = await run({ action: 'linked' });
  ok('signed in again: the pick, the start and the place are kept', r.picked.fca_A1 === 'business_debit_card' && !r.accounts[0].asleep && r.since === '2027-01-01' && feed().cursors.fca_A1 === 'fctxnref_0004');
  F.down = true; now += 86400000;
  r = await run({ action: 'review' });
  ok('when Stripe is down, what is already here still shows, with the reason', /did not answer/.test(r.problem) && r.rows.length === 4);
  F.down = false;
  await run(pick(['fca_A1', 'fca_A2'], '2027-01-01')); await run(pick(['fca_A1'], '2027-01-01'));
  ok('an account taken out again stops being read at Stripe', F.count('accounts.unsubscribe') === 1 && F.calls.find((c) => c.name === 'accounts.unsubscribe').params[0] === 'fca_A2');
  now += 200 * 86400000; ok('the same start date is still fine half a year on', (await run(pick(['fca_A1'], '2027-01-01'))).since === '2027-01-01');

  const said = JSON.stringify(seen) + W.logs.join();
  ok('the sign-in secret goes to the sign-in page only: no other answer and no log has it', !said.includes(CLIENT_SECRET) && opened.length > 0);
  ok('the holder and the publishable key are not sent to the feed screen', !/cus_MADEUP|pk_live/.test(said));
  ok('the private account\'s charges are nowhere', !/PRIVATE THING/.test(said + JSON.stringify([...db.store.values()])));

  r = await run({ action: 'disconnect' });
  ok('disconnect lets both accounts go at Stripe, erases every waiting line, keeps the saved costs', r.disconnected && r.revoked && F.linked.every((x) => x.status === 'disconnected') && ![...db.store.keys()].some((k) => k.startsWith('bankFeedLines/')) && db.store.has('expenses/hand-1'), r);
  let calls = F.calls.length; r = await run({ action: 'review' });
  ok('after that nothing is read', r.connected === false && F.calls.length === calls && !r.accounts.length);
  ok('it still stops here when the server has no Stripe key, and says Stripe did not confirm', (await run({ action: 'disconnect' }, { io: { stripe: null } })).revoked === false);
  F.accounts.forEach((a) => { a.id += '_new'; delete a.holder; }); F.linked = []; F.gone = 'cus_MADEUP1';
  await run({ action: 'connect' }); F.signIn(); r = await run({ action: 'linked' });
  ok('connecting again starts after the last day read, on a new holder if the old one was deleted at Stripe', r.connected && r.since === '2027-02-13' && F.customers === 2 && F.idem === 'bank-feed-holder-' + OWNER + '-after-cus_MADEUP1', [r.since, F.customers, F.idem]);
  const callAs = (uid, claims) => fails(B.bankFeed({ auth: uid ? { uid, token: claims || {} } : null, data: { action: 'status' } }));
  eq('who: signed out, staff, a company admin, another company, a viewer are all refused', [await callAs(''), await callAs('rep-1', { companyId: OWNER, role: 'sales_rep' }), await callAs('admin-1', { companyId: OWNER, role: 'company_admin' }), await callAs('other-co'), await callAs(OWNER, { companyId: 'other-co' }), await callAs(OWNER, { role: 'viewer' })].map((e) => e && e.code),
    ['unauthenticated', 'permission-denied', 'permission-denied', 'permission-denied', 'permission-denied', 'permission-denied']);
  W.flags.bankFeed = false; ok('flag off: refused for the owner too', /not turned on/.test((await callAs(OWNER)).message));
  W.flags.bankFeed = true; ok('flag on: the owner gets in', (await B.bankFeed({ auth: { uid: OWNER, token: {} }, data: { action: 'status' } })).connected === true);
  ok('App Check is on and the Stripe key is the only secret', B.bankFeed.opts.enforceAppCheck === true && B.bankFeed.opts.secrets.map((x) => x.name).join() === 'STRIPE_SECRET_KEY');
  eq('a date that comes as midnight UTC is that date; any other is the local day', [T.bankDay(Date.parse('2027-01-05T00:00:00Z') / 1000, 'America/New_York'), T.bankDay(Date.parse('2027-01-05T03:00:00Z') / 1000, 'America/New_York')], ['2027-01-05', '2027-01-04']);

  console.log('D. WIRING');
  ok('no Firestore rule names these collections, so the default deny holds', !/bankFeed/.test(read('firestore.rules')) && /match \/\{document=\*\*\} \{\s*allow read, write: if false;/.test(read('firestore.rules')));
  const jsFiles = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((f) => (f.name === 'node_modules' ? [] : f.isDirectory() ? jsFiles(d + '/' + f.name) : /\.js$/.test(f.name) ? [d + '/' + f.name] : []));
  eq('no other server file reads them: not the assistants, not a report', jsFiles('functions').filter((f) => /bankFeeds|bankFeedLines|bank-feed'/.test(read(f))).sort(), ['functions/bank-feed.js', 'functions/index.js', 'functions/integrations/user-owned.js']);
  const reg = require('../functions/integrations/user-owned.js').FLAT_USER_COLLECTIONS;
  ok('an account erasure takes both', ['bankFeeds', 'bankFeedLines'].every((n) => reg.some((c) => c.name === n)));
  {
    const heads = (src) => { const r = JSON.parse(read('firebase.json')).hosting; const o = {}; (Array.isArray(r) ? r : [r]).forEach((h) => h.headers.filter((x) => x.source === src).forEach((x) => x.headers.forEach((k) => { o[k.key] = k.value; }))); return o; };
    const h = heads('/pro/bank-connect'), csp = h['Content-Security-Policy'];
    ok('the sign-in page lets the bank\'s window report back, is never cached, and runs no inline script', h['Cross-Origin-Opener-Policy'] === 'same-origin-allow-popups' && /no-store/.test(h['Cache-Control']) && /script-src-attr 'none'/.test(csp) && !/script-src[^;]*unsafe/.test(csp) && /frame-src https:\/\/js\.stripe\.com/.test(csp));
    ok('every other page keeps the closed setting', heads('**')['Cross-Origin-Opener-Policy'] === 'same-origin');
    const page = parseTags(read('docs/pro/bank-connect.html'));
    ok('the page stays out of search, and every script on it is a file of ours', /noindex/.test(page.$('meta[name=robots]').attrs.content) && page.$$('script').length === 2 && page.$$('script').every((t) => /^\/pro\/js\//.test(t.attrs.src || '')));
  }
  ok('one provider file, not two', fs.readdirSync(path.join(ROOT, 'functions')).filter((f) => /^bank-provider-/.test(f)).join() === 'bank-provider-stripe.js');
  ok('the button needs both flags and a login that is its own company', /enabled\('bankFeed'\) && window\.NBDFlags\.enabled\('bulkExpenseImport'\)/.test(read('docs/pro/js/expenses.js')));
  ok('the feed screen talks to no other site; the sign-in page loads Stripe\'s script and nothing else', !/https:\/\//.test(read('docs/pro/js/bank-feed.js')) && (read('docs/pro/js/pages/bank-connect.js').match(/https:\/\/[^"' ]+/g) || []).join() === 'https://js.stripe.com/v3/');

  console.log('\n' + (failed ? '✗' : '✓') + ' bank feed: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
